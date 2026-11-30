import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addOtherOrganization } from '../testing/documents.js';
import { queryTestDatabase } from '../testing/postgres.js';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/search: field words not understood', () => {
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

  /** The answer to searching `words`. */
  const searching = (words: string) => calls.search(`q=${encodeURIComponent(words)}`);

  /** The `400` listing exactly these problems. */
  const notUnderstood = (...problems: Record<string, unknown>[]) => ({
    status: 400,
    body: { code: 'search_words_not_understood', problems },
  });

  /** The one problem searching `words` (a single word) answers, of `kind`, with `more`. */
  const oneProblem = (words: string, kind: string, more: Record<string, unknown> = {}) =>
    notUnderstood({ word: words, start: 0, end: words.length, kind, ...more });

  it('lists a value that does not fit the field as wrong_value', async () => {
    await calls.field('Customer', 'text');
    await calls.field('Site', 'link');
    await calls.field('Amount', 'number');
    await calls.field('Paid', 'yes_no');

    for (const word of [
      'amount:lots',
      'amount:1,000',
      'amount:1e3',
      'amount:$5',
      'amount:5..1',
      'amount:*..*',
      'amount:1..2..3',
      'amount:>1..2',
      'amount:1..x',
      'amount:12.34567',
      'customer:>acme',
      'customer:<=a',
      'site:>acme',
      'paid:maybe',
      'paid:>yes',
      'paid:true',
    ]) {
      expect(await searching(word), word).toMatchObject(oneProblem(word, 'wrong_value'));
    }
  });

  it('lists a field word with nothing after it as missing_value', async () => {
    await calls.field('Customer', 'text');
    await calls.field('Amount', 'number');

    for (const word of ['customer:', 'customer:""', 'amount:>', 'Customer:=']) {
      expect(await searching(word), word).toMatchObject(oneProblem(word, 'missing_value'));
    }
  });

  it('lists a name no field has as unknown_key, with has: and no: too', async () => {
    await calls.field('Customer', 'text');

    for (const word of [
      'colour:red',
      '"colour":red',
      'has:colour',
      'no:"customer x"',
      'cüstomer:a',
    ]) {
      expect(await searching(word), word).toMatchObject(oneProblem(word, 'unknown_key'));
    }
  });

  it('lists a built-in key whose word fails beside a field of its name as builtin_key_wins', async () => {
    await calls.field('Type', 'text');
    await calls.field('Tag', 'text');
    await calls.field('no', 'text');

    expect(await searching('type:contract')).toMatchObject(
      oneProblem('type:contract', 'builtin_key_wins', { suggestion: '"Type":contract' }),
    );
    expect(await searching('invoice -TAG:"big deal"')).toMatchObject(
      notUnderstood({
        word: '-TAG:"big deal"',
        start: 8,
        end: 23,
        kind: 'builtin_key_wins',
        suggestion: '-"Tag":"big deal"',
      }),
    );
    expect(await searching('no:colour')).toMatchObject(
      oneProblem('no:colour', 'builtin_key_wins', { suggestion: '"no":colour' }),
    );
  });

  it('says which key each word was read as, and an option of a select field as an example', async () => {
    const amount = await calls.field('Amount', 'number');
    const status = await calls.field('Status', 'select');
    await calls.option(status, 'Open');
    await calls.option(status, 'Closed');
    await calls.field('Type', 'text');
    const field = (id: string, name: string, type: string) => ({ kind: 'field', id, name, type });
    const builtIn = (name: string) => ({ kind: 'builtin', name });

    const { body } = await searching(
      'AMOUNT:lots status:>open TAG:xyz has:colour colour:red type:contract after:soon',
    );

    expect(body.problems?.map(({ word, key, example }) => ({ word, key, example }))).toEqual([
      { word: 'AMOUNT:lots', key: field(amount, 'Amount', 'number'), example: undefined },
      { word: 'status:>open', key: field(status, 'Status', 'select'), example: 'Open' },
      { word: 'TAG:xyz', key: builtIn('tag'), example: undefined },
      { word: 'has:colour', key: builtIn('has'), example: undefined },
      { word: 'colour:red', key: undefined, example: undefined },
      { word: 'type:contract', key: builtIn('type'), example: undefined },
      { word: 'after:soon', key: builtIn('after'), example: undefined },
    ]);
  });

  it('lists every field problem at once, in the order typed, with where each sits', async () => {
    await calls.field('Customer', 'text');
    await calls.field('Amount', 'number');

    expect(
      await searching('invoice amount:lots  custmer:acme customer: -amount:>5 "x":1'),
    ).toMatchObject(
      notUnderstood(
        { word: 'amount:lots', start: 8, end: 19, kind: 'wrong_value' },
        { word: 'custmer:acme', start: 21, end: 33, kind: 'unknown_key' },
        { word: 'customer:', start: 34, end: 43, kind: 'missing_value' },
        { word: '"x":1', start: 55, end: 60, kind: 'unknown_key' },
      ),
    );
  });

  it("never reads another organization's fields or finds its documents", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    await queryTestDatabase(
      harness.databaseUrl,
      `insert into fields (organization_id, name, type, position, created_by)
       values ($1, 'Secret', 'text', 1, $2), ($1, 'Customer', 'text', 2, $2)`,
      [other.organizationId, other.userId],
    );
    await calls.add({ title: 'Invoice' }, other);
    const customer = await calls.field('Customer', 'text');
    const ours = await calls.add({ title: 'Invoice' });
    await calls.setValue(ours, customer, 'Acme');
    const empty = await calls.add({ title: 'Invoice' });

    expect(await searching('secret:x')).toMatchObject(oneProblem('secret:x', 'unknown_key'));
    expect(await searching('has:secret')).toMatchObject(oneProblem('has:secret', 'unknown_key'));
    expect(await calls.find('has:customer')).toEqual([ours]);
    expect(await calls.find('-customer:acme')).toEqual([empty]);
    expect(await calls.find('no:customer invoice')).toEqual([empty]);
  });
});
