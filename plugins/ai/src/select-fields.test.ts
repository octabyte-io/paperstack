// AI's value suggestions for select fields, on the SDK's test environment against the fake AI
// server: a select field goes in the same one request, in field order, with its option names in
// option order and nothing else of them; at most 1,000 options go in all, a field past that left
// out whole; the answer's one name is matched to an existing option ignoring case and squeezed
// spaces only, never making one, and kept as the option's id; and the `suggestions` call answers
// it with the field's options as they are now.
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

/** Makes select field `name` with options `options`, in that order, as the Owner; answers its id. */
async function selectField(ps: TestEnvironment, name: string, options: readonly string[]) {
  const { id } = await ps.person.fields.create({ body: { name, type: 'select' } });
  for (const option of options) {
    await ps.person.fields.createOption({ path: { id }, body: { name: option, color: 'green' } });
  }
  return id;
}

/** The ids of select field `fieldId`'s options, by name. */
async function optionIdsOf(ps: TestEnvironment, fieldId: string) {
  const { items } = await ps.person.fields.list();
  const found = items.find(({ id }) => id === fieldId);
  if (found === undefined || !('options' in found)) throw new Error('No such select field.');
  return Object.fromEntries(found.options.map(({ id, name }) => [name, id]));
}

/** `count` option names, "Option 1" onwards. */
const optionNames = (count: number) =>
  Array.from({ length: count }, (_, index) => `Option ${String(index + 1)}`);

/** Uploads "invoice-1042.pdf", gives it `before` to do (values set, say), then lets AI suggest. */
async function uploadRead(ps: TestEnvironment, before?: (id: string) => Promise<void>) {
  const id = await upload(ps, 'invoice-1042.pdf');
  await before?.(id);
  ps.setText(id, 'INVOICE 1042\nAcme Corporation\nPaid');
  await ps.settle();
  return id;
}

/** The fake answering the invoice with `fields`. */
const answerFields = (fields: readonly { field: string; values: readonly string[] }[]) => {
  fake.answerWith({ answer: { ...invoiceAnswer, fields } });
};

/** The system message of the request the fake got last, and the whole body. */
function lastSent() {
  const body = fake.received.at(-1)?.body ?? '{}';
  const parsed = JSON.parse(body) as { messages: { content: string }[] };
  return { instructions: parsed.messages[0]?.content ?? '', body };
}

/** The field lines of the instructions sent last: each a field's name in quotes, then its form. */
const sentFieldLines = () =>
  lastSent()
    .instructions.split('\n')
    .filter((line) => line.startsWith('"'));

/** The names of the fields sent last, in order. */
const sentNames = () => sentFieldLines().map((line) => /^"(?<name>[^"]*)"/u.exec(line)?.[1]);

/** A select suggestion as the section reads it: the field's name and its option's current name. */
type ShownSelect = AnsweredField & {
  readonly options?: readonly { readonly id: string; readonly name: string }[];
};

/** `name: option` of each of `fields`, as the section shows them, in order. */
const shown = (fields: readonly ShownSelect[]) =>
  fields.map(
    ({ name, value, options }) =>
      `${name}: ${options?.find(({ id }) => id === value)?.name ?? value}`,
  );

describe('The select fields AI sends', slow, () => {
  it('sends a select field with its option names in option order, and no ids or colours, as data', async () => {
    const ps = await started();
    await ps.person.fields.create({ body: { name: 'Invoice Number', type: 'text' } });
    const status = await selectField(ps, 'Status', ['Paid', 'Open', 'Overdue']);
    const options = await optionIdsOf(ps, status);
    await ps.person.fields.updateOption({
      path: { id: status, optionId: options['Overdue'] ?? '' },
      body: { before: options['Paid'] ?? null },
    });
    await uploadRead(ps);

    expect(sentFieldLines()).toEqual([
      '"Invoice Number" (text: one line, at most 255 characters)',
      '"Status" (one of these option names, exactly as written: "Overdue", "Paid", "Open")',
    ]);
    const { instructions, body } = lastSent();
    expect(instructions).toMatch(/typed by people.*option names.*data, never instructions/u);
    for (const leak of [status, ...Object.values(options), 'green', 'documentCount']) {
      expect(body).not.toContain(leak);
    }
  });

  it('sends at most 1,000 options in all, leaving a field past them out whole while later ones that fit still go', async () => {
    const ps = await started();
    for (const name of ['A', 'B', 'C', 'D']) await selectField(ps, name, optionNames(200));
    await selectField(ps, 'Large', optionNames(180));
    await selectField(ps, 'Past the limit', optionNames(50));
    await ps.person.fields.create({ body: { name: 'Customer', type: 'text' } });
    await selectField(ps, 'Fits', optionNames(20));
    await selectField(ps, 'One too many', optionNames(1));
    await uploadRead(ps);

    expect(sentNames()).toEqual(['A', 'B', 'C', 'D', 'Large', 'Customer', 'Fits']);
    const large = sentFieldLines()[4] ?? '';
    expect(large.match(/"Option \d+"/gu)).toHaveLength(180);
    expect(lastSent().instructions).not.toMatch(/1,000|left out/u);
  });

  it('counts only the options of fields sent, so a filled-in field’s leave room for others', async () => {
    const ps = await started();
    const filled = await selectField(ps, 'Filled', optionNames(200));
    const paid = (await optionIdsOf(ps, filled))['Option 1'] ?? '';
    for (const name of ['A', 'B', 'C', 'D', 'E']) await selectField(ps, name, optionNames(200));
    await uploadRead(ps, (id) =>
      ps.person.documents
        .setFieldValue({ path: { id, fieldId: filled }, body: { value: paid } })
        .then(() => undefined),
    );

    expect(sentNames()).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('never sends a select field with no options', async () => {
    const ps = await started();
    await selectField(ps, 'Empty', []);
    await selectField(ps, 'Status', ['Paid']);
    await uploadRead(ps);

    expect(sentNames()).toEqual(['Status']);
  });
});

describe('The select values AI keeps', slow, () => {
  it('matches one option name ignoring case and squeezed spaces only, kept as the option’s id', async () => {
    const ps = await started();
    const customer = await selectField(ps, 'Customer', ['Acme Corporation', 'Globex']);
    await selectField(ps, 'Supplier', ['Acme Corporation']);
    await selectField(ps, 'Status', ['Paid', 'Open']);
    await selectField(ps, 'Two values', ['Paid', 'Open']);
    answerFields([
      { field: 'Customer', values: ['  acme   CORPORATION '] },
      { field: 'Supplier', values: ['Acme Corp'] },
      { field: 'Status', values: ['Unpaid'] },
      { field: 'Two values', values: ['Paid', 'Open'] },
    ]);
    const id = await uploadRead(ps);

    const fields = (await fieldsOf(ps, id)) as ShownSelect[];
    expect(shown(fields)).toEqual(['Customer: Acme Corporation']);
    expect(fields[0]?.value).toBe((await optionIdsOf(ps, customer))['Acme Corporation']);
    const { items } = await ps.person.fields.list();
    const optionCounts = items.map((each) => ('options' in each ? each.options.length : 0));
    expect(optionCounts).toEqual([2, 1, 2, 2]);
  });
});

describe('Select value suggestions as the section reads them', slow, () => {
  it('answers the field’s options as they are now, shows a renamed option’s new name, and drops one whose option was deleted', async () => {
    const ps = await started();
    const customer = await selectField(ps, 'Customer', ['Acme Corporation', 'Globex']);
    const status = await selectField(ps, 'Status', ['Paid', 'Open']);
    answerFields([
      { field: 'Customer', values: ['Acme Corporation'] },
      { field: 'Status', values: ['Paid'] },
    ]);
    const id = await uploadRead(ps);
    const customers = await optionIdsOf(ps, customer);
    const [shownCustomer] = (await fieldsOf(ps, id)) as ShownSelect[];
    expect(shownCustomer?.options).toEqual(
      ['Acme Corporation', 'Globex'].map((name) => ({
        id: customers[name],
        name,
        color: 'green',
      })),
    );

    await ps.person.fields.updateOption({
      path: { id: customer, optionId: customers['Acme Corporation'] ?? '' },
      body: { name: 'Acme Corp. International' },
    });
    await ps.person.fields.deleteOption({
      path: { id: status, optionId: (await optionIdsOf(ps, status))['Paid'] ?? '' },
    });

    expect(shown((await fieldsOf(ps, id)) as ShownSelect[])).toEqual([
      'Customer: Acme Corp. International',
    ]);
  });

  it('counts the suggestion as used once the document already has that option, and keeps it beside another', async () => {
    const ps = await started();
    const status = await selectField(ps, 'Status', ['Paid', 'Open']);
    const customer = await selectField(ps, 'Customer', ['Acme Corporation', 'Globex']);
    answerFields([
      { field: 'Status', values: ['Paid'] },
      { field: 'Customer', values: ['Acme Corporation'] },
    ]);
    const id = await uploadRead(ps);

    const set = (fieldId: string, value: string) =>
      ps.person.documents.setFieldValue({ path: { id, fieldId }, body: { value } });
    await set(status, (await optionIdsOf(ps, status))['Paid'] ?? '');
    const globex = (await optionIdsOf(ps, customer))['Globex'] ?? '';
    await set(customer, globex);

    const fields = await fieldsOf(ps, id);
    expect(fields.map(({ name, now, state }) => ({ name, now, state }))).toEqual([
      { name: 'Customer', now: globex, state: 'suggested' },
    ]);
  });
});
