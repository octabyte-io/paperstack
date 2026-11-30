import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/search: fields by name', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof searchCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = searchCalls(harness);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** The ids found by `words`, in any order. */
  const found = async (words: string) => (await calls.find(words)).sort();

  /** Adds a document titled `title` with `value` in field `fieldId` (none when `undefined`). */
  async function addWith(title: string, fieldId: string, value: unknown): Promise<string> {
    const id = await calls.add({ title });
    if (value !== undefined) await calls.setValue(id, fieldId, value);
    return id;
  }

  /** The `words` echo of searching `words`. */
  async function echoOf(words: string) {
    const { status, body } = await calls.search(`q=${encodeURIComponent(words)}`);
    expect(status).toBe(200);
    return body.words;
  }

  it('finds a text value containing the word, ignoring case, and the whole value with :=', async () => {
    const customer = await calls.field('Customer', 'text');
    const acme = await addWith('Invoice A', customer, 'Acme Corp');
    const acmeLtd = await addWith('Invoice B', customer, 'ACME');
    await addWith('Invoice C', customer, 'Zeta');
    await addWith('Invoice D', customer, undefined);

    expect(await found('customer:acme')).toEqual([acme, acmeLtd].sort());
    expect(await found('Customer:CORP')).toEqual([acme]);
    expect(await found('customer:=acme')).toEqual([acmeLtd]);
    expect(await found('invoice customer:"acme corp"')).toEqual([acme]);
    expect(await echoOf('customer:=acme')).toEqual([
      {
        kind: 'key',
        text: 'customer:=acme',
        start: 0,
        end: 14,
        negated: false,
        key: { kind: 'field', id: customer, name: 'Customer', type: 'text' },
        value: { kind: 'text', match: 'is', value: 'acme' },
      },
    ]);
  });

  it('keeps a comma in a text value, and a quoted value with its spaces and escapes', async () => {
    const note = await calls.field('Note', 'text');
    const hello = await addWith('A', note, 'hello, world');
    const quoted = await addWith('B', note, 'say "hi" \\ bye');
    await addWith('C', note, 'hello world');

    expect(await found('note:hello,')).toEqual([hello]);
    expect(await found('note:"hello, world"')).toEqual([hello]);
    expect(await found('note:"\\"hi\\" \\\\"')).toEqual([quoted]);
  });

  it('reads a link value with colons unquoted, contains as typed and := the whole address', async () => {
    const site = await calls.field('Site', 'link');
    const acme = await addWith('A', site, 'https://acme.com/orders');
    const home = await addWith('B', site, 'acme.com');
    await addWith('C', site, 'https://zeta.org');

    expect(await found('site:https://acme.com')).toEqual([acme, home].sort());
    expect(await found('site:=acme.com')).toEqual([home]);
    expect(await found('site:ACME.COM/orders')).toEqual([acme]);
  });

  it('finds a number that is, compares with > < >= <=, and keeps both ends of a range', async () => {
    const amount = await calls.field('Amount', 'number');
    const negative = await addWith('A', amount, '-20');
    const small = await addWith('B', amount, '99.50');
    const middle = await addWith('C', amount, '100');
    const large = await addWith('D', amount, '500');
    await addWith('E', amount, undefined);

    expect(await found('amount:100')).toEqual([middle]);
    expect(await found('amount:99.5')).toEqual([small]);
    expect(await found('amount:-20')).toEqual([negative]);
    expect(await found('amount:>100')).toEqual([large]);
    expect(await found('amount:<100')).toEqual([negative, small].sort());
    expect(await found('amount:>=100')).toEqual([middle, large].sort());
    expect(await found('amount:<=99.50')).toEqual([negative, small].sort());
    expect(await found('amount:99.50..100')).toEqual([small, middle].sort());
    expect(await found('amount:100..*')).toEqual([middle, large].sort());
    expect(await found('amount:*..99.50')).toEqual([negative, small].sort());
    expect(await found('amount:-20..-20')).toEqual([negative]);
  });

  it('echoes a number with its comparison, and a range with open ends as null', async () => {
    const amount = await calls.field('Amount', 'number');
    const key = { kind: 'field', id: amount, name: 'Amount', type: 'number' };

    expect(await echoOf('amount:>=100 amount:*..500')).toMatchObject([
      { key, value: { kind: 'number', op: '>=', value: '100' } },
      { key, value: { kind: 'number_range', from: null, to: '500' } },
    ]);
    expect(await echoOf('amount:1..2')).toMatchObject([
      { key, value: { kind: 'number_range', from: '1', to: '2' } },
    ]);
  });

  it('finds a yes/no answer by yes or no, ignoring case', async () => {
    const paid = await calls.field('Paid', 'yes_no');
    const yes = await addWith('A', paid, true);
    const no = await addWith('B', paid, false);
    await addWith('C', paid, undefined);

    expect(await found('paid:yes')).toEqual([yes]);
    expect(await found('PAID:No')).toEqual([no]);
    expect(await echoOf('paid:yes')).toMatchObject([{ value: { kind: 'yes_no', value: true } }]);
  });

  it('reaches a field whose name holds spaces by quoting it, its name ignoring case', async () => {
    const number = await calls.field('Invoice Number', 'text');
    const id = await addWith('A', number, 'INV-2041');
    await addWith('B', number, 'INV-1999');

    expect(await found('"Invoice Number":INV-2041')).toEqual([id]);
    expect(await found('"invoice number":inv-2041')).toEqual([id]);
  });

  it('asks for a filled or empty field with has: and no:, and -has: is no:', async () => {
    const customer = await calls.field('Customer', 'text');
    const number = await calls.field('Invoice Number', 'text');
    const filled = await addWith('A', customer, 'Acme');
    const empty = await addWith('B', customer, undefined);
    await calls.setValue(empty, number, 'INV-1');

    expect(await found('has:customer')).toEqual([filled]);
    expect(await found('no:Customer')).toEqual([empty]);
    expect(await found('-has:customer')).toEqual([empty]);
    expect(await found('has:"invoice number"')).toEqual([empty]);
    expect(await echoOf('no:customer')).toMatchObject([
      {
        key: { kind: 'builtin', name: 'no' },
        value: {
          kind: 'filled',
          of: { kind: 'field', id: customer, name: 'Customer', type: 'text' },
        },
      },
    ]);
  });

  it('leaves out what a - field word matches, keeping documents with no value', async () => {
    const customer = await calls.field('Customer', 'text');
    const amount = await calls.field('Amount', 'number');
    const acme = await addWith('A', customer, 'Acme');
    const zeta = await addWith('B', customer, 'Zeta');
    const none = await addWith('C', customer, undefined);
    await calls.setValue(zeta, amount, '50');

    expect(await found('-customer:acme')).toEqual([zeta, none].sort());
    expect(await found('-amount:>10')).toEqual([acme, none].sort());
    expect(await echoOf('-customer:acme')).toMatchObject([{ negated: true }]);
  });

  it('lets a built-in key win over a field of its name, the quoted key reaching the field', async () => {
    const type = await calls.field('Type', 'text');
    const tag = await calls.field('Tag', 'text');
    const contract = await addWith('A', type, 'Contract');
    await calls.setValue(contract, tag, 'paid');
    const tagged = await calls.add({ title: 'B' });
    await calls.tag('Paid', [tagged]);

    expect(await found('"Type":contract')).toEqual([contract]);
    expect(await found('tag:paid')).toEqual([tagged]);
    expect(await found('"tag":paid')).toEqual([contract]);
  });
});
