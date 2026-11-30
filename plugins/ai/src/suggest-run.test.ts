// One AI run's work, on the SDK's test environment against the fake AI server: each run reads the
// settings fresh, asking every feature not Off in one single request; and when a try fails for
// good, the provider's own words go only into the job run's failed item, after AI's own message,
// cut to 500 characters and the key out of sight: never the section's answer, the run row or the
// log. What people see for each way the provider fails is in `provider-errors.test.tsx`.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  fakeSettings,
  fieldsOf,
  slow,
  startAi,
  suggestionsOf,
  tagsOf,
  testKey,
  upload,
} from '../testing/ai.js';
import {
  type FakeAiServer,
  type FakeAnswer,
  startFakeAiServer,
} from '../testing/fake-ai-server.js';
import { aiRuns } from './data/ai-runs.js';

let fake: FakeAiServer;
let ps: TestEnvironment;

beforeAll(async () => {
  fake = await startFakeAiServer();
  ps = await startAi({ settings: fakeSettings(fake.address) });
  await ps.person.tags.create({ body: { name: 'invoice', color: 'blue' } });
  await ps.person.fields.create({ body: { name: 'Customer', type: 'text' } });
});

/** Every feature back on Suggest: a test's own settings are kept until saved again. */
const everySuggested = {
  title: 'suggest',
  description: 'suggest',
  tags: 'suggest',
  fields: 'suggest',
};

afterEach(async () => {
  await ps.plugin.saveSettings({ ...fakeSettings(fake.address), ...everySuggested });
});

afterAll(async () => {
  await ps.close();
  await fake[Symbol.asyncDispose]();
});

/** Uploads an invoice whose words are read while the fake answers `answer`; answers its id. */
async function uploadAnswered(answer: FakeAnswer) {
  fake.answerWith(answer);
  const id = await upload(ps, 'invoice-1042.pdf');
  ps.setText(id, 'INVOICE 1042\nAcme Corporation\nTotal due: 1,200.00 EUR');
  await ps.settle();
  return id;
}

/** The request the fake got last: its instructions, and what its answer's schema requires. */
function lastSent() {
  const parsed = JSON.parse(fake.received.at(-1)?.body ?? '{}') as {
    messages: { content: string }[];
    response_format: { json_schema: { schema: { required: string[] } } };
  };
  return {
    instructions: parsed.messages[0]?.content ?? '',
    required: parsed.response_format.json_schema.schema.required,
  };
}

/** The failed items of the latest job run. */
const lastFailedItems = () => ps.jobRuns().at(-1)?.failedItems ?? [];

describe('an AI run’s settings', slow, () => {
  it('follow each feature’s own setting within one single request per document', async () => {
    await ps.plugin.saveSettings({
      ...fakeSettings(fake.address),
      title: 'off',
      description: 'off',
    });
    const before = fake.received.length;

    const id = await uploadAnswered({
      answer: { tags: ['invoice'], fields: [{ field: 'Customer', values: ['Acme Corporation'] }] },
    });

    expect(fake.received).toHaveLength(before + 1);
    const { instructions, required } = lastSent();
    expect(required).toEqual(['tags', 'fields']);
    expect(instructions.split('\n')).toContain('invoice');
    expect(instructions).toContain('"Customer"');
    expect(await suggestionsOf(ps, id)).toMatchObject({ suggestions: [] });
    expect((await tagsOf(ps, id)).map(({ name }) => name)).toEqual(['invoice']);
    expect(await fieldsOf(ps, id)).toMatchObject([{ name: 'Customer' }]);
  });

  it('are taken as saved just now on the very next run, with no restart', async () => {
    await ps.plugin.saveSettings({ ...fakeSettings(fake.address), tags: 'off', fields: 'off' });

    await uploadAnswered({ answer: { title: 'Invoice 1042', description: 'For Acme.' } });

    expect(lastSent().required).toEqual(['title', 'description']);
  });
});

describe('the provider’s own words', slow, () => {
  const long = `Incorrect API key provided: sk-test-****9e2b. ${'You can find your API key at https://platform.openai.com/account/api-keys. '.repeat(10)}`;

  it('go only into the failed item’s error, cut to 500 characters, the key out of sight', async () => {
    const id = await uploadAnswered({
      status: 401,
      error: { error: { message: long, type: 'invalid_request_error', code: 'invalid_api_key' } },
    });

    const [failed] = lastFailedItems();
    expect(failed?.error).toMatch(
      /^Your API key was refused\. .* The provider answered 401: Incorrect API key provided: \[secret\] You can find/u,
    );
    expect(failed?.error).toHaveLength(500);
    const answer = await suggestionsOf(ps, id);
    expect(answer).toMatchObject({ run: { state: 'failed', reason: 'keyRefused' } });
    const elsewhere = JSON.stringify([await ps.db.select().from(aiRuns), ps.log, answer]);
    expect(elsewhere).not.toMatch(/Incorrect API key|account\/api-keys/u);
    expect(JSON.stringify(ps.jobRuns())).not.toContain(testKey.slice(0, 8));
  });

  it('never show the whole key, when a server echoes it', async () => {
    await uploadAnswered({
      status: 403,
      error: { error: `key ${testKey} is not allowed here` },
    });

    expect(lastFailedItems()[0]?.error).toContain('The provider answered 403: key [secret] is not');
    expect(JSON.stringify(ps.jobRuns())).not.toContain(testKey);
  });
});
