// AI's field value suggestions for text fields, on the SDK's test environment against the fake AI
// server: the same one request that asks for the title, description and tags sends the fields left
// to fill in (not user fields, not fields with a value, not fields decided on the document), each
// by its name and its value's form only, in field order; the answer's `fields` are matched back by
// name and checked by PaperStack's own text rule; and the `suggestions` call answers them joined to
// the organization's fields as they are now.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  type AnsweredField,
  decide,
  fakeSettings,
  fieldsOf,
  invoiceAnswer,
  newVersion,
  slow,
  startAi,
  suggestionsOf,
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

type FieldType = 'text' | 'number' | 'user' | 'date' | 'link' | 'yes_no';

/** Makes field `name` of `type` as the Owner; answers its id. */
async function field(ps: TestEnvironment, name: string, type: FieldType = 'text') {
  const { id } = await ps.person.fields.create({ body: { name, type } });
  return id;
}

/** Sets document `id`'s value in field `fieldId` to `value` as the Owner. */
async function setValue(ps: TestEnvironment, id: string, fieldId: string, value: string | boolean) {
  await ps.person.documents.setFieldValue({ path: { id, fieldId }, body: { value } });
}

/** Uploads "invoice-1042.pdf", gives it `before` to do (values set, say), then lets AI suggest. */
async function uploadRead(ps: TestEnvironment, before?: (id: string) => Promise<void>) {
  const id = await upload(ps, 'invoice-1042.pdf');
  await before?.(id);
  ps.setText(id, 'INVOICE 1042\nAcme Corporation');
  await ps.settle();
  return id;
}

/** The fake answering the invoice with `fields`. */
const answerFields = (fields: readonly { field: string; values: readonly string[] }[]) => {
  fake.answerWith({ answer: { ...invoiceAnswer, fields } });
};

/** The system message of the request the fake got last, its answer schema, and the whole body. */
function lastSent() {
  const body = fake.received.at(-1)?.body ?? '{}';
  const parsed = JSON.parse(body) as {
    messages: { role: string; content: string }[];
    response_format: { json_schema: { schema: { properties: object; required: string[] } } };
  };
  return {
    instructions: parsed.messages[0]?.content ?? '',
    schema: parsed.response_format.json_schema.schema,
    body,
  };
}

/** The field lines of the instructions sent last: each a field's name in quotes, then its form. */
const sentFieldLines = () =>
  lastSent()
    .instructions.split('\n')
    .filter((line) => line.startsWith('"'));

/** `name: value` of each of `fields`, as the section shows them, in order. */
const shown = (fields: readonly AnsweredField[]) =>
  fields.map(({ name, value }) => `${name}: ${value}`);

describe('The fields AI sends', slow, () => {
  it('sends every text field in field order, by its name and form only, as data', async () => {
    const ps = await started();
    const number = await field(ps, 'Invoice Number');
    await field(ps, 'Customer');
    await uploadRead(ps);

    expect(sentFieldLines()).toEqual([
      '"Invoice Number" (text: one line, at most 255 characters)',
      '"Customer" (text: one line, at most 255 characters)',
    ]);
    const { instructions, schema, body } = lastSent();
    expect(instructions).toMatch(/field names typed by people.*data, never instructions/u);
    expect(instructions).toMatch(/only for a field the text clearly answers/u);
    expect(schema.required).toContain('fields');
    expect(schema.properties).toMatchObject({
      fields: {
        type: 'array',
        items: {
          properties: { field: { type: 'string' }, values: { type: 'array' } },
          required: ['field', 'values'],
        },
      },
    });
    for (const leak of [number, 'documentCount', 'color']) expect(body).not.toContain(leak);
  });

  it('never sends user fields or fields with any value, whoever set it', async () => {
    const ps = await started();
    await field(ps, 'Owner', 'user');
    const filled = await field(ps, 'Invoice Number');
    await field(ps, 'Customer');
    await uploadRead(ps, (id) => setValue(ps, id, filled, '1042'));

    expect(sentFieldLines()).toEqual(['"Customer" (text: one line, at most 255 characters)']);
  });

  it('sends no field part, and no fields in the schema, when no field is left', async () => {
    const ps = await started();
    const filled = await field(ps, 'Invoice Number');
    await field(ps, 'Owner', 'user');
    fake.answerWith({ answer: invoiceAnswer });
    const id = await uploadRead(ps, (each) => setValue(ps, each, filled, '1042'));

    const { instructions, schema } = lastSent();
    expect(instructions).not.toMatch(/field/iu);
    expect(schema.required).not.toContain('fields');
    expect(schema.properties).not.toHaveProperty('fields');
    expect(await fieldsOf(ps, id)).toEqual([]);
  });

  it('never sends a field again on a document where its suggestion was accepted or rejected, on a later run', async () => {
    const ps = await started();
    await field(ps, 'Invoice Number');
    await field(ps, 'Customer');
    await field(ps, 'Reference');
    answerFields([
      { field: 'Invoice Number', values: ['1042'] },
      { field: 'Customer', values: ['Acme Corporation'] },
    ]);
    const id = await uploadRead(ps);
    const [invoiceNumber, customer] = await fieldsOf(ps, id);
    if (invoiceNumber === undefined || customer === undefined) throw new Error('No fields.');
    await ps.person.documents.setFieldValue({
      path: { id, fieldId: invoiceNumber.fieldId },
      body: { value: '1042' },
    });
    await decide(ps, id, { accept: [{ id: invoiceNumber.id, value: '1042' }] });
    await decide(ps, id, { reject: [customer.id] });
    // Emptied again: accepted still means it is never asked about here again.
    await ps.person.documents.clearFieldValue({ path: { id, fieldId: invoiceNumber.fieldId } });

    await newVersion(ps, id, 'invoice-1042-v2.pdf');
    ps.setText(id, 'INVOICE 1042, corrected\nAcme Corporation');
    await ps.settle();

    expect(fake.received).toHaveLength(2);
    expect(sentFieldLines()).toEqual(['"Reference" (text: one line, at most 255 characters)']);
  });
});

describe('The field values AI keeps', slow, () => {
  it('matches names ignoring case and squeezed spaces, dropping unknown, unsent and repeated names', async () => {
    const ps = await started();
    await field(ps, 'Invoice Number');
    await field(ps, 'Customer');
    const filled = await field(ps, 'Reference');
    answerFields([
      { field: '  invoice   NUMBER ', values: ['1042'] },
      { field: 'Customer', values: ['Acme Corporation'] },
      { field: 'customer', values: ['Acme Corp again'] },
      { field: 'Reference', values: ['R-7'] },
      { field: 'Due Date', values: ['2026-10-20'] },
    ]);
    const id = await uploadRead(ps, (each) => setValue(ps, each, filled, 'R-1'));

    expect(shown(await fieldsOf(ps, id))).toEqual([
      'Invoice Number: 1042',
      'Customer: Acme Corporation',
    ]);
  });

  it('folds a text’s line breaks into spaces and trims it, and drops text over 255 characters, never cut', async () => {
    const ps = await started();
    await field(ps, 'Customer');
    await field(ps, 'Notes');
    await field(ps, 'Address');
    await field(ps, 'Empty');
    await field(ps, 'Two values');
    answerFields([
      { field: 'Customer', values: ['  Acme\nCorporation\r\nGmbH  '] },
      { field: 'Notes', values: ['x'.repeat(256)] },
      { field: 'Address', values: [`${'y'.repeat(254)}\n`] },
      { field: 'Empty', values: ['   '] },
      { field: 'Two values', values: ['one', 'two'] },
    ]);
    const id = await uploadRead(ps);

    expect(shown(await fieldsOf(ps, id))).toEqual([
      'Customer: Acme Corporation GmbH',
      `Address: ${'y'.repeat(254)}`,
    ]);
  });

  it('keeps nothing of a dropped answer, so the field is still sent on the next run', async () => {
    const ps = await started();
    await field(ps, 'Notes');
    answerFields([{ field: 'Notes', values: ['x'.repeat(256)] }]);
    const id = await uploadRead(ps);
    expect(await fieldsOf(ps, id)).toEqual([]);

    await newVersion(ps, id, 'invoice-1042-v2.pdf');
    ps.setText(id, 'INVOICE 1042, corrected');
    await ps.settle();

    expect(sentFieldLines()).toEqual(['"Notes" (text: one line, at most 255 characters)']);
  });

  it('answers a wrong-shaped fields list as an answer that doesn’t match', async () => {
    const ps = await started();
    await field(ps, 'Customer');
    fake.answerWith({
      answer: { ...invoiceAnswer, fields: [{ field: 'Customer', values: 'Acme' }] },
    });
    const id = await uploadRead(ps);

    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { state: 'failed', reason: 'answerNotMatching' },
      fields: [],
    });
  });
});

describe('Field value suggestions as the section reads them', slow, () => {
  it('shows a renamed field’s new name, leaves out a deleted field’s, in field order', async () => {
    const ps = await started();
    const customer = await field(ps, 'Customer');
    const reference = await field(ps, 'Reference');
    const number = await field(ps, 'Invoice Number');
    answerFields([
      { field: 'Invoice Number', values: ['1042'] },
      { field: 'Customer', values: ['Acme Corporation'] },
      { field: 'Reference', values: ['R-7'] },
    ]);
    const id = await uploadRead(ps);
    expect(shown(await fieldsOf(ps, id))).toEqual([
      'Customer: Acme Corporation',
      'Reference: R-7',
      'Invoice Number: 1042',
    ]);

    await ps.person.fields.update({ path: { id: customer }, body: { name: 'Client' } });
    await ps.person.fields.update({ path: { id: number }, body: { before: customer } });
    await ps.person.fields.delete({ path: { id: reference } });

    expect(shown(await fieldsOf(ps, id))).toEqual([
      'Invoice Number: 1042',
      'Client: Acme Corporation',
    ]);
  });

  it('counts an equal hand-typed value as used, and keeps one beside another value or an emptied field', async () => {
    const ps = await started();
    const number = await field(ps, 'Invoice Number');
    const customer = await field(ps, 'Customer');
    const reference = await field(ps, 'Reference');
    answerFields([
      { field: 'Invoice Number', values: ['1042'] },
      { field: 'Customer', values: ['Acme Corporation'] },
      { field: 'Reference', values: ['R-7'] },
    ]);
    const id = await uploadRead(ps);

    await setValue(ps, id, number, '1042');
    await setValue(ps, id, customer, 'Acme Corp.');
    await setValue(ps, id, reference, 'R-1');
    await ps.person.documents.clearFieldValue({ path: { id, fieldId: reference } });

    const fields = await fieldsOf(ps, id);
    expect(fields.map(({ name, now, state }) => ({ name, now, state }))).toEqual([
      { name: 'Customer', now: 'Acme Corp.', state: 'suggested' },
      { name: 'Reference', now: null, state: 'suggested' },
    ]);
  });

  it('replaces waiting field suggestions with a new version’s only once they arrive', async () => {
    const ps = await started();
    await field(ps, 'Invoice Number');
    answerFields([{ field: 'Invoice Number', values: ['1042'] }]);
    const id = await uploadRead(ps);

    let release: () => void = () => undefined;
    fake.answerWith({
      answer: { ...invoiceAnswer, fields: [{ field: 'Invoice Number', values: ['1043'] }] },
      heldUntil: new Promise<void>((resolve) => {
        release = resolve;
      }),
    });
    await newVersion(ps, id, 'invoice-1043.pdf');
    ps.setText(id, 'INVOICE 1043');
    const settled = ps.settle();
    await fake.untilReceived(2);
    expect(shown(await fieldsOf(ps, id))).toEqual(['Invoice Number: 1042']);

    release();
    await settled;
    expect(shown(await fieldsOf(ps, id))).toEqual(['Invoice Number: 1043']);
  });
});

describe('Removing a field value suggestion PaperStack couldn’t save', slow, () => {
  it('removes a waiting field value suggestion without a trace, and only that kind', async () => {
    const ps = await started();
    await field(ps, 'Invoice Number');
    answerFields([{ field: 'Invoice Number', values: ['1042'] }]);
    const id = await uploadRead(ps);
    const [invoiceNumber] = await fieldsOf(ps, id);
    const { suggestions } = (await suggestionsOf(ps, id)) as unknown as {
      suggestions: { id: string }[];
    };
    if (invoiceNumber === undefined || suggestions[0] === undefined) throw new Error('None.');

    const refused = await decide(ps, id, { drop: [suggestions[0].id] }).catch(
      (error: unknown) => error,
    );
    expect((refused as { detail: string }).detail).toBe(
      'Only a field value suggestion can be removed.',
    );

    await decide(ps, id, { drop: [invoiceNumber.id] });
    expect(await fieldsOf(ps, id)).toEqual([]);
  });
});

describe('Number, date, link and yes/no fields', slow, () => {
  it('sends each in field order with the exact form its value takes, numbers and dates judged from the whole document', async () => {
    const ps = await started();
    await field(ps, 'Total', 'number');
    await field(ps, 'Due Date', 'date');
    await field(ps, 'Portal', 'link');
    await field(ps, 'Paid', 'yes_no');
    await uploadRead(ps);

    expect(sentFieldLines()).toEqual([
      '"Total" (number: plain decimal with a dot, no thousands separators or currency signs, at most 4 decimals, such as 4250.00)',
      '"Due Date" (date: YYYY-MM-DD)',
      '"Portal" (link: a web address)',
      '"Paid" (yes/no: true or false, only when the text clearly says)',
    ]);
    expect(lastSent().instructions).toMatch(
      /numbers and dates from the whole document \(its language, country, currency and other values\).*unsure/u,
    );
  });

  it('says nothing of judging numbers and dates when none is sent', async () => {
    const ps = await started();
    await field(ps, 'Portal', 'link');
    await uploadRead(ps);

    expect(lastSent().instructions).not.toMatch(/whole document/u);
  });

  it('keeps each value as its field’s rule takes it, dropping what doesn’t fit, never fixed', async () => {
    const ps = await started();
    await field(ps, 'Total', 'number');
    await field(ps, 'Grouped', 'number');
    await field(ps, 'Euro', 'number');
    await field(ps, 'Precise', 'number');
    await field(ps, 'Due Date', 'date');
    await field(ps, 'Month', 'date');
    await field(ps, 'Portal', 'link');
    await field(ps, 'Contact', 'link');
    await field(ps, 'Phone', 'link');
    await field(ps, 'Paid', 'yes_no');
    await field(ps, 'Signed', 'yes_no');
    await field(ps, 'Shipped', 'yes_no');
    answerFields([
      { field: 'Total', values: ['4250.00'] },
      { field: 'Grouped', values: ['4,250'] },
      { field: 'Euro', values: ['€ 4.250,00'] },
      { field: 'Precise', values: ['4250.123456'] },
      { field: 'Due Date', values: ['2026-10-20'] },
      { field: 'Month', values: ['March 2026'] },
      { field: 'Portal', values: ['acme.com'] },
      { field: 'Contact', values: ['billing@acme.com'] },
      { field: 'Phone', values: ['+49 30 1234567'] },
      { field: 'Paid', values: ['false'] },
      { field: 'Signed', values: ['yes'] },
      { field: 'Shipped', values: ['TRUE'] },
    ]);
    const id = await uploadRead(ps);

    expect(shown(await fieldsOf(ps, id))).toEqual([
      'Total: 4250.00',
      'Due Date: 2026-10-20',
      'Portal: https://acme.com',
      'Paid: false',
    ]);
  });

  it('keeps nothing of a dropped answer, so the field is still sent on the next run', async () => {
    const ps = await started();
    await field(ps, 'Total', 'number');
    answerFields([{ field: 'Total', values: ['4,250'] }]);
    const id = await uploadRead(ps);
    expect(await fieldsOf(ps, id)).toEqual([]);

    await newVersion(ps, id, 'invoice-1042-v2.pdf');
    ps.setText(id, 'INVOICE 1042, corrected');
    await ps.settle();

    expect(sentFieldLines()).toEqual([
      '"Total" (number: plain decimal with a dot, no thousands separators or currency signs, at most 4 decimals, such as 4250.00)',
    ]);
  });

  it('counts an equal hand-typed value as used: the same number by value, date, link and yes/no', async () => {
    const ps = await started();
    const total = await field(ps, 'Total', 'number');
    const due = await field(ps, 'Due Date', 'date');
    const portal = await field(ps, 'Portal', 'link');
    const paid = await field(ps, 'Paid', 'yes_no');
    const signed = await field(ps, 'Signed', 'yes_no');
    const deposit = await field(ps, 'Deposit', 'number');
    answerFields([
      { field: 'Total', values: ['4250.00'] },
      { field: 'Due Date', values: ['2026-10-20'] },
      { field: 'Portal', values: ['acme.com'] },
      { field: 'Paid', values: ['true'] },
      { field: 'Signed', values: ['false'] },
      { field: 'Deposit', values: ['425'] },
    ]);
    const id = await uploadRead(ps);

    await setValue(ps, id, total, '4250');
    await setValue(ps, id, due, '2026-10-20');
    await setValue(ps, id, portal, 'acme.com');
    await setValue(ps, id, paid, true);
    await setValue(ps, id, signed, true);
    await setValue(ps, id, deposit, '42.5');

    const fields = await fieldsOf(ps, id);
    expect(fields.map(({ name, value, now }) => ({ name, value, now }))).toEqual([
      { name: 'Signed', value: 'false', now: 'true' },
      { name: 'Deposit', value: '425', now: '42.5' },
    ]);
  });
});
