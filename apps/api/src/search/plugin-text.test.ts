import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bearer } from '../testing/access-tokens.js';
import { addHrPeople, fileInto, makeHrFolders } from '../testing/hidden-hr.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { handInText } from '../testing/plugin-texts.js';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

/** A snippet as the answer carries it. */
type Snippet = {
  parts: { text: string; match: boolean }[];
  cutBefore: boolean;
  cutAfter: boolean;
}[];

/** A snippet's quotes as plain strings, each matched part in brackets: `Paid at [Starbucks]`. */
const quotesOf = (snippet: Snippet | undefined) =>
  (snippet ?? []).map(({ parts }) =>
    parts.map((part) => (part.match ? `[${part.text}]` : part.text)).join(''),
  );

// Search finds a document by its plugin text (ADR 0114) as it does by its file text: any text of
// the current version, ranked and quoted alike, a document's names still first.
describe('GET /api/v1/search: what a search finds in plugin text', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof searchCalls>;
  /** The token of `ocr`, a plugin holding `documents:write`. */
  let ocr: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = searchCalls(harness);
  });

  beforeEach(async () => {
    await harness.reset();
    ocr = await addPluginToken(harness, { name: 'ocr', scopes: ['documents:write'] });
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Hands in `text` as OCR's plugin text for version `number` (`1` unless given) of `id`. */
  async function putPluginText(id: string, text: string, number = 1): Promise<void> {
    const answer = await handInText(harness.url, id, text, {
      number: String(number),
      headers: bearer(ocr),
    });
    expect(answer.status).toBe(200);
  }

  /** The ids found by `words`, in any order. */
  const found = async (words: string) => (await calls.find(words)).sort();

  /** Each result of searching `words` (first page), by id: its snippet's quotes. */
  async function quotes(words: string): Promise<Map<string, string[]>> {
    const { status, body } = await calls.search(`q=${encodeURIComponent(words)}&limit=100`);
    expect(status).toBe(200);
    return new Map(
      (body.items ?? []).map((item) => [item.id, quotesOf(item.snippet as Snippet | undefined)]),
    );
  }

  it('finds a document by a word only in its plugin text, quoting and highlighting it', async () => {
    const receipt = await calls.add({ title: 'Receipt', mimeType: 'image/jpeg' });
    await putPluginText(receipt, 'STARBUCKS Store 1234 Latte 4.50');

    expect(await found('starbucks')).toEqual([receipt]);
    expect((await quotes('starbucks')).get(receipt)).toEqual(['[STARBUCKS] Store 1234 Latte']);
  });

  it('ranks a document found by plugin text as one with the same words in its file text, names first', async () => {
    const day = (n: number) => `2026-10-0${String(n + 1)}T09:00:00Z`;
    const byPlugin = await calls.add({ title: 'Scan one', createdAt: day(1) });
    await putPluginText(byPlugin, 'Harbour gate pass');
    const byFile = await calls.add({ title: 'Scan two', createdAt: day(2) });
    await calls.putText(byFile, 'Harbour gate pass');
    const newerByPlugin = await calls.add({ title: 'Scan three', createdAt: day(3) });
    await putPluginText(newerByPlugin, 'Harbour gate pass');
    // Its file text matches weakly (one word of many), its plugin text strongly: the best counts.
    const best = await calls.add({ title: 'Scan four', createdAt: day(4) });
    await calls.putText(best, `${'filler words of a long letter '.repeat(20)}harbour`);
    await putPluginText(best, 'Harbour');
    const weak = await calls.add({ title: 'Scan five', createdAt: day(5) });
    await calls.putText(weak, `${'filler words of a long letter '.repeat(20)}harbour`);
    const named = await calls.add({ title: 'Harbour fees', createdAt: day(0) });

    // Equal texts tie, so the newest comes first whichever text holds the words.
    expect(await calls.find('harbour gate')).toEqual([newerByPlugin, byFile, byPlugin]);
    expect(await calls.find('harbour')).toEqual([
      named,
      best,
      newerByPlugin,
      byFile,
      byPlugin,
      weak,
    ]);
  });

  it('finds free words in different texts, but a quoted phrase only inside one text', async () => {
    const id = await calls.add({ title: 'Scan' });
    await calls.putText(id, 'Paid at the harbour');
    await putPluginText(id, 'gate number 5');

    expect(await found('harbour gate')).toEqual([id]);
    expect(await found('"harbour gate"')).toEqual([]);
    expect(await found('"gate number"')).toEqual([id]);
    expect(await found('-gate')).toEqual([]);
  });

  it('quotes one text only, the file text when both match equally', async () => {
    const tie = await calls.add({ title: 'Receipt' });
    await calls.putText(tie, 'Paid at Starbucks today');
    await putPluginText(tie, 'Paid at Starbucks again');
    const split = await calls.add({ title: 'Receipt' });
    await calls.putText(split, 'Coffee at Starbucks downtown');
    await putPluginText(split, 'Receipt number 12 printed');
    const better = await calls.add({ title: 'Scan' });
    await calls.putText(better, `${'filler words of a long letter '.repeat(20)}starbucks`);
    await putPluginText(better, 'Starbucks Latte');

    const found = await quotes('starbucks');
    expect(found.get(tie)).toEqual(['Paid at [Starbucks] today']);
    expect(found.get(better)).toEqual(['[Starbucks] Latte']);
    const splitQuotes = (await quotes('starbucks number')).get(split);
    expect([['Coffee at [Starbucks] downtown'], ['Receipt [number] 12 printed']]).toContainEqual(
      splitQuotes,
    );
  });

  it("never searches an older version's plugin text", async () => {
    const id = await calls.add({ title: 'Scan', mimeType: 'image/png' });
    await putPluginText(id, 'Starbucks');
    await calls.addVersion(id, 'image/png');

    expect(await found('starbucks')).toEqual([]);

    await putPluginText(id, 'Costa', 2);
    expect(await found('costa')).toEqual([id]);
    expect(await found('starbucks')).toEqual([]);
  });

  it('never finds a document a Member may not see by its plugin text', async () => {
    const people = await addHrPeople(harness);
    const { hr } = await makeHrFolders(harness, people);
    const payslip = await calls.add({ title: 'Payslip', mimeType: 'image/jpeg' });
    const open = await calls.add({ title: 'Notice', mimeType: 'image/jpeg' });
    for (const id of [payslip, open]) await putPluginText(id, 'The salary is set out below.');
    await fileInto(harness.databaseUrl, hr, [payslip]);

    const titles = async (cookie: string) => {
      const { status, body } = await calls.search('q=salary&limit=100', cookie);
      expect(status).toBe(200);
      return (body.items ?? []).map((item) => [item.title, JSON.stringify(item.snippet)]);
    };
    const forAli = await titles(people.cookies.ali);
    expect(forAli.map(([title]) => title)).toEqual(['Notice']);
    expect((await titles(people.cookies.sara)).map(([title]) => title).sort()).toEqual([
      'Notice',
      'Payslip',
    ]);
  });
});
