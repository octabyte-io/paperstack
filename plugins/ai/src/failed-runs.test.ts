// AI runs that can't finish, on the SDK's test environment against the fake AI server: a file with
// no words, or one PaperStack couldn't read, starts no run and calls no provider, waiting for OCR; a
// provider that is busy or briefly away is tried again by the normal tries, and a lasting failure
// ends the run failed with a reason from AI's own fixed list, never the provider's words. A failed
// run makes no suggestions.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { fakeSettings, slow, startAi, suggestionsOf, testKey, upload } from '../testing/ai.js';
import {
  type FakeAiServer,
  type FakeAnswer,
  startFakeAiServer,
} from '../testing/fake-ai-server.js';
import { aiRuns } from './data/ai-runs.js';
import { aiSuggestions } from './data/ai-suggestions.js';

const invoiceText = 'INVOICE 1042\nAcme Corporation\nTotal due: 1,200.00 EUR';

const answer = {
  title: 'Invoice 1042 from Acme Corporation',
  description: 'Acme Corporation invoice 1042 for 1,200.00 EUR.',
  tags: [],
};

let fake: FakeAiServer;
/** The test environments a test started, closed after it. */
let open: TestEnvironment[] = [];

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer });
});

afterEach(async () => {
  await Promise.all(open.map((ps) => ps.close()));
  open = [];
  await fake[Symbol.asyncDispose]();
});

/** AI started on the fake, closed after the test. */
async function started() {
  const ps = await startAi({ settings: fakeSettings(fake.address) });
  open.push(ps);
  return ps;
}

/** AI on the fake answering `answers` in turn, with one invoice upload whose words were read. */
async function uploadAnswered(...answers: FakeAnswer[]) {
  fake.answerInTurn(...answers);
  const ps = await started();
  const id = await upload(ps, 'invoice-1042.pdf');
  ps.setText(id, invoiceText);
  await ps.settle();
  return { ps, id };
}

describe('a file AI has nothing to work from yet', slow, () => {
  it('saves nothing for a file with no real words, waiting for OCR, with no call to the provider', async () => {
    const ps = await started();
    const id = await upload(ps, 'blank.pdf');

    ps.setText(id, ' \n\t ');
    await ps.settle();

    expect(fake.received).toEqual([]);
    expect(ps.jobRuns()).toEqual([]);
    expect(await suggestionsOf(ps, id)).toMatchObject({ run: null, suggestions: [] });
  });

  it('saves nothing for a file PaperStack couldn’t read, waiting for OCR, with no call to the provider', async () => {
    const ps = await started();
    const id = await upload(ps, 'broken.pdf');

    ps.failText(id);
    await ps.settle();

    expect(fake.received).toEqual([]);
    expect(ps.jobRuns()).toEqual([]);
    expect(await suggestionsOf(ps, id)).toMatchObject({ run: null, suggestions: [] });
  });
});

describe('a provider that is busy or briefly away', slow, () => {
  it('is tried again by itself: a 500 then an answer ends done', async () => {
    const { ps, id } = await uploadAnswered({ serverError: 500 }, { answer });

    expect(fake.received).toHaveLength(2);
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', failedItems: [] }]);
    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { state: 'done', reason: null },
      suggestions: [{ value: answer.title }, { value: answer.description }],
    });
  });

  it('ends a try at once on a 429 asking for a longer wait than the try has, never sleeping', async () => {
    const before = Date.now();
    const { ps, id } = await uploadAnswered({ busy: true, retryAfterSeconds: 120 }, { answer });

    expect(Date.now() - before).toBeLessThan(20_000);
    expect(fake.received).toHaveLength(2);
    expect(await suggestionsOf(ps, id)).toMatchObject({ run: { state: 'done' } });
  });

  it('ends the run failed with its reason once the last of its 5 tries fails', async () => {
    const { ps, id } = await uploadAnswered({ serverError: 503 });

    expect(fake.received).toHaveLength(5);
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished_with_failures' }]);
    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { state: 'failed', reason: 'serverError' },
      suggestions: [],
    });
  });
});

describe('a failure no try helps', slow, () => {
  it.each([
    ['a refused key (401)', 'keyRefused', 'keyRefused'],
    ['an account out of credit', 'outOfCredit', 'outOfCredit'],
    ['an unknown model', 'unknownModel', 'unknownModel'],
    ['a server that can’t give checked answers', 'schemaRejected', 'noCheckedAnswers'],
    ['a text too long for the model (400)', 'tooLong', 'documentRefused'],
    ['a refusal by the AI', 'refusal', 'aiRefused'],
    ['an answer cut short', 'cutOff', 'answerCutShort'],
  ] as const)('fails at once on %s, with its own reason', async (_, given, reason) => {
    const { ps, id } = await uploadAnswered(given);

    expect(fake.received).toHaveLength(1);
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished_with_failures' }]);
    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { state: 'failed', reason },
      suggestions: [],
    });
  });

  it('fails at once on a text too big for the server (413)', async () => {
    const { ps, id } = await uploadAnswered({
      status: 413,
      error: { error: { message: 'Request entity too large', type: 'invalid_request_error' } },
    });

    expect(fake.received).toHaveLength(1);
    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { state: 'failed', reason: 'documentRefused' },
    });
  });

  it('keeps the provider’s error text only in the failed item, never the part of the key it echoes', async () => {
    const { ps, id } = await uploadAnswered('keyRefused');

    const kept = JSON.stringify([
      await ps.db.select().from(aiRuns),
      await ps.db.select().from(aiSuggestions),
      ps.log,
      await suggestionsOf(ps, id),
    ]);
    expect(fake.received).toHaveLength(1);
    expect(kept).not.toContain(testKey.slice(0, 8));
    expect(kept).not.toMatch(/incorrect api key/iu);
    const failedItems = JSON.stringify(ps.jobRuns());
    expect(failedItems).toMatch(/Incorrect API key provided: \[secret\]/u);
    expect(failedItems).not.toContain(testKey.slice(0, 8));
  });
});
