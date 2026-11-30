// AI's per-feature settings, on the SDK's test environment against the fake AI server: Title,
// Description, Tags and Fields each Off, Suggest or Fill in automatically (see
// `automatic-fill.test.ts` and `fill-tags-and-fields.test.ts`), read fresh by each run. An Off
// feature is not asked: nothing about it is sent (no tag names with Tags Off, no field list with
// Fields Off), its part is left out of the answer's schema, and a part the AI answers for it anyway is ignored; the others still go in the
// same one request. "Allow new tags" off asks only for existing tags and drops new names. With all
// four Off nothing is sent at all, and "Use AI on new uploads" off blocks only the start on upload.
import type { TestEnvironment, TestSettings } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  connectionOf,
  fakeSettings,
  fieldsOf,
  slow,
  startAi,
  suggest,
  suggestionsOf,
  tagsOf,
  upload,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';

/** An answer with every part, as a server ignoring the schema might send it. */
const fullAnswer = {
  title: 'Invoice 1042 from Acme Corporation',
  description: 'Acme Corporation invoice 1042 for 1,200.00 EUR.',
  tags: ['invoice', 'supplier'],
  fields: [{ field: 'Customer', values: ['Acme Corporation'] }],
};

let fake: FakeAiServer;
/** The test environments a test started, closed after it. */
let open: TestEnvironment[] = [];

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer: fullAnswer });
});

afterEach(async () => {
  await Promise.all(open.map((ps) => ps.close()));
  open = [];
  await fake[Symbol.asyncDispose]();
});

/**
 * AI started on the fake with `settings` on top, with tags "invoice" and "paid" and a text field
 * "Customer"; closed after the test.
 */
async function started(settings: TestSettings = {}) {
  const ps = await startAi({ settings: { ...fakeSettings(fake.address), ...settings } });
  open.push(ps);
  await ps.person.tags.create({ body: { name: 'invoice', color: 'blue' } });
  const { id: paid } = await ps.person.tags.create({ body: { name: 'paid', color: 'green' } });
  await ps.person.fields.create({ body: { name: 'Customer', type: 'text' } });
  return { ps, paid };
}

/** Uploads "invoice-1042.pdf" carrying tag `paid`, and lets AI suggest once its words are read. */
async function uploadRead(ps: TestEnvironment, paid: string) {
  const id = await upload(ps, 'invoice-1042.pdf');
  await ps.person.documents.addTag({ path: { id, tagId: paid } });
  ps.setText(id, 'INVOICE 1042\nAcme Corporation');
  await ps.settle();
  return id;
}

/** The request the fake got last: its whole body, instructions, text and answer schema. */
function lastSent() {
  const body = fake.received.at(-1)?.body ?? '{}';
  const parsed = JSON.parse(body) as {
    messages: { content: string }[];
    response_format: { json_schema: { schema: { properties: object; required: string[] } } };
  };
  return {
    body,
    instructions: parsed.messages[0]?.content ?? '',
    text: parsed.messages[1]?.content ?? '',
    schema: parsed.response_format.json_schema.schema,
  };
}

/** The kinds of the title and description suggestions of document `id`. */
const valueKindsOf = async (ps: TestEnvironment, id: string) =>
  ((await suggestionsOf(ps, id)) as unknown as { suggestions: { kind: string }[] }).suggestions.map(
    ({ kind }) => kind,
  );

describe('An Off feature', slow, () => {
  it('with Tags Off, sends no tag names at all and asks for no tags; tags answered anyway are ignored', async () => {
    const { ps, paid } = await started({ tags: 'off' });
    const id = await uploadRead(ps, paid);

    const { instructions, text, schema } = lastSent();
    expect(fake.received).toHaveLength(1);
    expect(instructions.split('\n')).not.toContain('invoice');
    expect(text).not.toMatch(/tag/iu);
    expect(instructions).not.toContain('paid');
    expect(instructions).not.toMatch(/tag/iu);
    expect(schema.properties).not.toHaveProperty('tags');
    expect(schema.required).not.toContain('tags');
    expect(await tagsOf(ps, id)).toEqual([]);
    expect(await valueKindsOf(ps, id)).toEqual(['title', 'description']);
    expect(await fieldsOf(ps, id)).toMatchObject([{ name: 'Customer', value: 'Acme Corporation' }]);
  });

  it('with Fields Off, sends no field list and asks for no fields; fields answered anyway are ignored', async () => {
    const { ps, paid } = await started({ fields: 'off' });
    const id = await uploadRead(ps, paid);

    const { body, schema } = lastSent();
    expect(body).not.toContain('Customer');
    expect(schema.properties).not.toHaveProperty('fields');
    expect(await fieldsOf(ps, id)).toEqual([]);
    expect((await tagsOf(ps, id)).map(({ name }) => name)).toEqual(['invoice', 'supplier']);
  });

  it('with Title Off, asks for no title and ignores one answered anyway', async () => {
    const { ps, paid } = await started({ title: 'off' });
    const id = await uploadRead(ps, paid);

    const { instructions, text, schema } = lastSent();
    expect(schema.properties).not.toHaveProperty('title');
    expect(schema.required).not.toContain('title');
    expect(instructions).not.toMatch(/title/iu);
    expect(text).not.toMatch(/title/iu);
    expect(await valueKindsOf(ps, id)).toEqual(['description']);
  });

  it('with Description Off, asks for no description and ignores one answered anyway', async () => {
    const { ps, paid } = await started({ description: 'off' });
    const id = await uploadRead(ps, paid);

    const { instructions, text, schema } = lastSent();
    expect(schema.properties).not.toHaveProperty('description');
    expect(instructions).not.toMatch(/description/iu);
    expect(text).not.toMatch(/description/iu);
    expect(await valueKindsOf(ps, id)).toEqual(['title']);
  });

  it('keeps an answer missing an Off feature’s part, or holding a wrong one, as matching', async () => {
    fake.answerWith({ answer: { description: 'For Acme.', title: 7, tags: 'invoice' } });
    const { ps, paid } = await started({ title: 'off', tags: 'off', fields: 'off' });
    const id = await uploadRead(ps, paid);

    expect(fake.received).toHaveLength(1);
    expect(await valueKindsOf(ps, id)).toEqual(['description']);
  });
});

describe('Saving a feature setting', slow, () => {
  it('refuses a value that is none of its options, naming them', async () => {
    const { ps } = await started();

    await expect(ps.plugin.saveSettings({ title: 'always' })).rejects.toThrow(
      'Title must be one of Off, Suggest, Fill in automatically',
    );
    await expect(ps.plugin.saveSettings({ title: 'fill', tags: null })).resolves.toBeUndefined();
  });
});

describe('Fill in automatically for tags and fields', slow, () => {
  it('asks in the same one request, fills what it may and leaves the rest waiting', async () => {
    const { ps, paid } = await started({ tags: 'fill', fields: 'fill' });
    const id = await uploadRead(ps, paid);

    expect(lastSent().schema.required).toEqual(['title', 'description', 'tags', 'fields']);
    expect(await valueKindsOf(ps, id)).toEqual(['title', 'description']);
    const document = await ps.person.documents.get({ path: { id } });
    expect(document.tags.map(({ name }) => name).toSorted()).toEqual(['invoice', 'paid']);
    expect(document.values.map(({ value }) => value)).toEqual(['Acme Corporation']);
    expect((await tagsOf(ps, id)).map(({ name }) => name)).toEqual(['supplier']);
    expect(await fieldsOf(ps, id)).toEqual([]);
  });
});

describe('Allow new tags', slow, () => {
  it('off, asks only for the organization’s own tags and drops new names', async () => {
    const { ps, paid } = await started({ newTags: false });
    const id = await uploadRead(ps, paid);

    const { instructions } = lastSent();
    expect(instructions).toMatch(/only tags from the organization’s list/u);
    expect(instructions).not.toMatch(/suggest a new tag/u);
    expect(await tagsOf(ps, id)).toMatchObject([{ name: 'invoice', new: false }]);
  });

  it('off, with no tags left to pick from, asks for none', async () => {
    fake.answerWith({ answer: { ...fullAnswer, tags: ['supplier'] } });
    const ps = await startAi({ settings: { ...fakeSettings(fake.address), newTags: false } });
    open.push(ps);
    const id = await upload(ps, 'invoice-1042.pdf');
    ps.setText(id, 'INVOICE 1042');
    await ps.settle();

    expect(lastSent().instructions).toContain('The organization has no tags yet, so suggest none.');
    expect(await tagsOf(ps, id)).toEqual([]);
  });

  it('does nothing while Tags is Off', async () => {
    const { ps, paid } = await started({ tags: 'off', newTags: false });
    const id = await uploadRead(ps, paid);

    expect(lastSent().instructions).not.toMatch(/tag/iu);
    expect(await tagsOf(ps, id)).toEqual([]);
  });
});

/** All four features Off. */
const allOff = { title: 'off', description: 'off', tags: 'off', fields: 'off' } as const;

describe('All four features Off', slow, () => {
  it('saves, never asks for settings, and starts nothing on an upload: no job, no run, no request', async () => {
    const { ps, paid } = await started(allOff);
    const id = await uploadRead(ps, paid);

    expect(ps.plugin.state).toBe('on');
    expect(fake.received).toEqual([]);
    expect(ps.jobRuns()).toEqual([]);
    expect(await suggestionsOf(ps, id)).toMatchObject({
      allOff: true,
      justAdded: false,
      run: null,
      suggestions: [],
    });
  });

  it('refuses Suggest with the same line, sending nothing', async () => {
    const { ps, paid } = await started(allOff);
    const id = await uploadRead(ps, paid);

    await expect(suggest(ps, id)).rejects.toMatchObject({
      code: 'plugin_call_failed',
      detail:
        'All AI features are off. An Owner or Admin can turn them on in Settings → Plugins → AI.',
    });
    await ps.settle();
    expect(fake.received).toEqual([]);
    expect(ps.jobRuns()).toEqual([]);
  });

  it('says so in the Connection box’s answer', async () => {
    const { ps } = await started(allOff);

    expect(await connectionOf(ps)).toMatchObject({ setUp: true, allOff: true });
  });

  it('turned on again, asks on the very next upload', async () => {
    const { ps, paid } = await started(allOff);
    await ps.plugin.saveSettings({ description: 'suggest' });
    const id = await uploadRead(ps, paid);

    expect(fake.received).toHaveLength(1);
    expect(await suggestionsOf(ps, id)).toMatchObject({ allOff: false });
    expect(await valueKindsOf(ps, id)).toEqual(['description']);
  });
});

describe('Use AI on new uploads', slow, () => {
  it('off, a saved value kept, blocks only the start on upload: Suggest still asks', async () => {
    const { ps, paid } = await started({ autoSuggest: false });
    const id = await uploadRead(ps, paid);
    expect(fake.received).toEqual([]);

    await suggest(ps, id);
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    expect(await valueKindsOf(ps, id)).toEqual(['title', 'description']);
  });
});
