import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addOtherOrganization } from '../testing/documents.js';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/search: search words not understood', () => {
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

  it("lists a tag name no tag has as unknown_value, never as the list's 404", async () => {
    const paid = await calls.add({ title: 'Invoice' });
    await calls.tag('Paid', [paid]);

    expect(await searching('tag:pais')).toMatchObject(
      notUnderstood({ word: 'tag:pais', start: 0, end: 8, kind: 'unknown_value' }),
    );
    expect(await searching('invoice -tag:paid,nope')).toMatchObject(
      notUnderstood({ word: '-tag:paid,nope', start: 8, end: 22, kind: 'unknown_value' }),
    );
  });

  it('lists a key that is neither built in nor understood yet as unknown_key', async () => {
    expect(await searching('colour:red')).toMatchObject(
      notUnderstood({ word: 'colour:red', start: 0, end: 10, kind: 'unknown_key' }),
    );
    expect(await searching('"tag":paid')).toMatchObject(
      notUnderstood({ word: '"tag":paid', start: 0, end: 10, kind: 'unknown_key' }),
    );
    expect(await searching('has:colour')).toMatchObject(
      notUnderstood({ word: 'has:colour', start: 0, end: 10, kind: 'unknown_key' }),
    );
  });

  it('lists a key with nothing after it as missing_value', async () => {
    expect(await searching('invoice tag:')).toMatchObject(
      notUnderstood({ word: 'tag:', start: 8, end: 12, kind: 'missing_value' }),
    );
    expect(await searching('tag:"" no:')).toMatchObject(
      notUnderstood(
        { word: 'tag:""', start: 0, end: 6, kind: 'missing_value' },
        { word: 'no:', start: 7, end: 10, kind: 'missing_value' },
      ),
    );
  });

  it('lists every problem at once, in the order typed, with where each sits', async () => {
    const id = await calls.add({ title: 'Invoice' });
    await calls.tag('Paid', [id]);

    const answer = await searching('invoice  -custmer:acme tag:paid tag:nope Ünïcode tag:');

    expect(answer).toMatchObject(
      notUnderstood(
        { word: '-custmer:acme', start: 9, end: 22, kind: 'unknown_key' },
        { word: 'tag:nope', start: 32, end: 40, kind: 'unknown_value' },
        { word: 'tag:', start: 49, end: 53, kind: 'missing_value' },
      ),
    );
    expect(answer.body).toMatchObject({ status: 400, detail: '3 search words need fixing.' });
  });

  it('takes 20 free words beside key words, and lists the 21st as too_many_words', async () => {
    const id = await calls.add({ title: 'a' });
    await calls.tag('Paid', [id]);
    const words = (count: number) => Array.from({ length: count }, () => 'a').join(' ');

    expect(await calls.find(`${words(20)} tag:paid has:tag`)).toEqual([id]);
    expect(await searching(`${words(22)} tag:paid`)).toMatchObject(
      notUnderstood({
        word: 'a',
        start: 40,
        end: 41,
        kind: 'too_many_words',
        cap: { words: 'free', most: 20, count: 22 },
      }),
    );
  });

  it('takes 10 key words, a comma list counting once, and lists the 11th as too_many_words', async () => {
    const id = await calls.add({ title: 'Invoice' });
    await calls.tag('Paid', [id]);
    const keys = (count: number) => Array.from({ length: count }, () => 'tag:paid,paid').join(' ');

    expect(await calls.find(`invoice ${keys(10)}`)).toEqual([id]);
    expect(await searching(`${keys(10)} -no:tag tag:nope`)).toMatchObject(
      notUnderstood(
        {
          word: '-no:tag',
          start: 140,
          end: 147,
          kind: 'too_many_words',
          cap: { words: 'key', most: 10, count: 12 },
        },
        { word: 'tag:nope', start: 148, end: 156, kind: 'unknown_value' },
      ),
    );
  });

  it('takes 5 field words, and lists the 6th as too_many_words', async () => {
    const id = await calls.add({ title: 'Invoice' });
    const customer = await calls.field('Customer', 'text');
    await calls.setValue(id, customer, 'Acme');
    const fieldWords = (count: number) =>
      Array.from({ length: count }, () => '-"customer":zeta').join(' ');

    expect(await calls.find(`${fieldWords(4)} customer:acme has:customer`)).toEqual([id]);
    expect(await searching(`${fieldWords(6)} has:customer`)).toMatchObject(
      notUnderstood({
        word: '-"customer":zeta',
        start: 85,
        end: 101,
        kind: 'too_many_words',
        cap: { words: 'field', most: 5, count: 6 },
      }),
    );
  });

  it("never reads another organization's tags or finds its documents", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    const theirs = await calls.add({ title: 'Invoice' }, other);
    await calls.add({ title: 'Invoice' }, other);
    await calls.tag('Secret', [theirs], other);
    await calls.tag('Paid', [theirs], other);
    const ours = await calls.add({ title: 'Invoice' });
    const ourUntagged = await calls.add({ title: 'Invoice' });
    await calls.tag('Paid', [ours]);

    expect(await searching('tag:secret')).toMatchObject(
      notUnderstood({ word: 'tag:secret', start: 0, end: 10, kind: 'unknown_value' }),
    );
    expect(await calls.find('tag:paid')).toEqual([ours]);
    expect(await calls.find('has:tag')).toEqual([ours]);
    expect(await calls.find('no:tag')).toEqual([ourUntagged]);
    expect(await calls.find('-tag:paid')).toEqual([ourUntagged]);
  });
});
