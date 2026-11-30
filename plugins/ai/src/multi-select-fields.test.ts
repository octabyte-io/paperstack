// AI's value suggestions for multi-select fields, on the SDK's test environment against the fake
// AI server: a multi-select field with no option picked goes in the same one request, in field
// order, with its option names, counted in the same 1,000-option budget as select fields; each
// answered name is matched to an existing option on its own, unmatched and repeated ones dropped,
// and the rest kept as the list of option ids; and the `suggestions` call answers it with the
// field's options as they are now, losing only a deleted option, and counting it as used once
// every suggested option is on the document.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  type AnsweredField,
  fakeSettings,
  fieldsOf,
  invoiceAnswer,
  slow,
  startAi,
  upload,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';

let fake: FakeAiServer;
/** The test environments a test started, closed after it. */
let open: TestEnvironment[] = [];

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer: { ...invoiceAnswer, fields: [] } });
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

/**
 * Makes a field of `type` named `name` with options `options`, in that order, as the Owner;
 * answers its id and its option ids by name.
 */
async function optionsField(
  ps: TestEnvironment,
  name: string,
  options: readonly string[],
  type: 'select' | 'multi_select' = 'multi_select',
) {
  const { id } = await ps.person.fields.create({ body: { name, type } });
  const ids: Record<string, string> = {};
  for (const option of options) {
    const added = await ps.person.fields.createOption({
      path: { id },
      body: { name: option, color: 'blue' },
    });
    ids[option] = added.id;
  }
  return { id, options: ids };
}

/** `count` option names, "Option 1" onwards. */
const optionNames = (count: number) =>
  Array.from({ length: count }, (_, index) => `Option ${String(index + 1)}`);

/** Uploads "invoice-1042.pdf", gives it `before` to do (options picked, say), then lets AI suggest. */
async function uploadRead(ps: TestEnvironment, before?: (id: string) => Promise<void>) {
  const id = await upload(ps, 'invoice-1042.pdf');
  await before?.(id);
  ps.setText(id, 'INVOICE 1042\nConsulting and hosting');
  await ps.settle();
  return id;
}

/** The fake answering the invoice with `fields`. */
const answerFields = (fields: readonly { field: string; values: readonly string[] }[]) => {
  fake.answerWith({ answer: { ...invoiceAnswer, fields } });
};

/** The field lines of the instructions sent last: each a field's name in quotes, then its form. */
function sentFieldLines() {
  const body = fake.received.at(-1)?.body ?? '{}';
  const parsed = JSON.parse(body) as { messages: { content: string }[] };
  return (parsed.messages[0]?.content ?? '').split('\n').filter((line) => line.startsWith('"'));
}

/** The names of the fields sent last, in order. */
const sentNames = () => sentFieldLines().map((line) => /^"(?<name>[^"]*)"/u.exec(line)?.[1]);

/** A suggestion as the section reads it, with the field's options as they are now. */
type ShownOptions = AnsweredField & {
  readonly options?: readonly { readonly id: string; readonly name: string }[];
};

/** `name: option, option` of each of `fields`, as the section shows them, in order. */
const shown = (fields: readonly ShownOptions[]) =>
  fields.map(({ name, value, options = [] }) => {
    const ids = JSON.parse(value) as string[];
    return `${name}: ${ids.map((id) => options.find((option) => option.id === id)?.name ?? id).join(', ')}`;
  });

/** Picks option `optionId` of multi-select field `fieldId` on document `id`, by hand. */
const pick = (ps: TestEnvironment, id: string, fieldId: string, optionId: string) =>
  ps.person.documents.addFieldOption({ path: { id, fieldId, optionId } }).then(() => undefined);

describe('The multi-select fields AI sends', slow, () => {
  it('sends a multi-select field with its option names in option order, but not one with an option picked', async () => {
    const ps = await started();
    const services = await optionsField(ps, 'Services', ['Consulting', 'Hosting', 'Support']);
    const picked = await optionsField(ps, 'Projects', ['Apollo', 'Gemini']);
    await uploadRead(ps, (id) => pick(ps, id, picked.id, picked.options['Gemini'] ?? ''));

    expect(sentFieldLines()).toEqual([
      '"Services" (a list of one or more of these option names, each exactly as written: "Consulting", "Hosting", "Support")',
    ]);
    const body = fake.received.at(-1)?.body ?? '';
    for (const leak of [services.id, ...Object.values(services.options), 'blue']) {
      expect(body).not.toContain(leak);
    }
  });

  it('counts multi-select options in the same 1,000-option budget as select fields', async () => {
    const ps = await started();
    for (const name of ['A', 'B', 'C']) await optionsField(ps, name, optionNames(200), 'select');
    await optionsField(ps, 'Services', optionNames(200));
    await optionsField(ps, 'Products', optionNames(190));
    await optionsField(ps, 'Projects', optionNames(20));
    await optionsField(ps, 'Status', optionNames(10), 'select');
    await optionsField(ps, 'Empty', []);
    await uploadRead(ps);

    expect(sentNames()).toEqual(['A', 'B', 'C', 'Services', 'Products', 'Status']);
  });
});

describe('The multi-select values AI keeps', slow, () => {
  it('matches each name on its own, dropping unmatched and repeated ones, kept as option ids in option order', async () => {
    const ps = await started();
    const services = await optionsField(ps, 'Services', ['Consulting', 'Hosting', 'Support']);
    await optionsField(ps, 'Projects', ['Apollo', 'Gemini']);
    answerFields([
      { field: 'Services', values: ['hosting', 'Training', '  CONSULTING ', 'Hosting'] },
      { field: 'Projects', values: ['Mercury', 'Apollo program'] },
    ]);
    const id = await uploadRead(ps);

    const fields = (await fieldsOf(ps, id)) as ShownOptions[];
    expect(shown(fields)).toEqual(['Services: Consulting, Hosting']);
    expect(JSON.parse(fields[0]?.value ?? '')).toEqual([
      services.options['Consulting'],
      services.options['Hosting'],
    ]);
    const { items } = await ps.person.fields.list();
    expect(items.map((each) => ('options' in each ? each.options.length : 0))).toEqual([3, 2]);
  });
});

describe('Multi-select value suggestions as the section reads them', slow, () => {
  it('shows a renamed option’s new name, loses only a deleted option, and drops the suggestion once none is left', async () => {
    const ps = await started();
    const services = await optionsField(ps, 'Services', ['Consulting', 'Hosting', 'Support']);
    const projects = await optionsField(ps, 'Projects', ['Apollo', 'Gemini']);
    answerFields([
      { field: 'Services', values: ['Consulting', 'Hosting'] },
      { field: 'Projects', values: ['Apollo'] },
    ]);
    const id = await uploadRead(ps);
    expect(shown((await fieldsOf(ps, id)) as ShownOptions[])).toEqual([
      'Services: Consulting, Hosting',
      'Projects: Apollo',
    ]);

    await ps.person.fields.updateOption({
      path: { id: services.id, optionId: services.options['Consulting'] ?? '' },
      body: { name: 'Advice' },
    });
    await ps.person.fields.deleteOption({
      path: { id: services.id, optionId: services.options['Hosting'] ?? '' },
    });
    await ps.person.fields.deleteOption({
      path: { id: projects.id, optionId: projects.options['Apollo'] ?? '' },
    });

    expect(shown((await fieldsOf(ps, id)) as ShownOptions[])).toEqual(['Services: Advice']);
  });

  it('counts the suggestion as used once every suggested option is on the document, and keeps it while one is missing', async () => {
    const ps = await started();
    const services = await optionsField(ps, 'Services', ['Consulting', 'Hosting', 'Support']);
    const projects = await optionsField(ps, 'Projects', ['Apollo', 'Gemini']);
    answerFields([
      { field: 'Services', values: ['Consulting', 'Hosting'] },
      { field: 'Projects', values: ['Apollo', 'Gemini'] },
    ]);
    const id = await uploadRead(ps);

    await pick(ps, id, services.id, services.options['Hosting'] ?? '');
    await pick(ps, id, services.id, services.options['Support'] ?? '');
    await pick(ps, id, services.id, services.options['Consulting'] ?? '');
    await pick(ps, id, projects.id, projects.options['Gemini'] ?? '');

    const fields = await fieldsOf(ps, id);
    expect(fields.map(({ name, now, state }) => ({ name, now, state }))).toEqual([
      {
        name: 'Projects',
        now: JSON.stringify([projects.options['Gemini']]),
        state: 'suggested',
      },
    ]);
  });
});
