import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

/** A snippet as the answer carries it: quotes, each a list of parts and whether text was left out around it. */
type Snippet = {
  parts: { text: string; match: boolean }[];
  cutBefore: boolean;
  cutAfter: boolean;
}[];

/**
 * A snippet's quotes as plain strings, each matched part in brackets and "…" where text was left
 * out: `… see the [termination] clause …`.
 */
const quotesOf = (snippet: Snippet) =>
  snippet.map(
    ({ parts, cutBefore, cutAfter }) =>
      (cutBefore ? '… ' : '') +
      parts.map((part) => (part.match ? `[${part.text}]` : part.text)).join('') +
      (cutAfter ? ' …' : ''),
  );

describe('GET /api/v1/search: the snippet of matched file text in each result', () => {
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

  /** Each result of searching `words` (first page), by id: its snippet, or undefined. */
  async function snippets(words: string): Promise<Map<string, Snippet | undefined>> {
    const { status, body } = await calls.search(`q=${encodeURIComponent(words)}&limit=100`);
    expect(status).toBe(200);
    return new Map(
      (body.items ?? []).map((item) => [item.id, item.snippet as Snippet | undefined]),
    );
  }

  it('quotes the text around the matched word, only when the file text matched', async () => {
    const contract = await calls.add({ title: 'Acme contract' });
    await calls.putText(contract, 'Either side may end it: see the termination clause on page 9.');
    const letter = await calls.add({ title: 'Termination letter' });
    const unread = await calls.add({ title: 'Termination notice' });
    await calls.putText(letter, 'Dear Sir or Madam, we write about your lease.');

    const found = await snippets('termination');
    expect([...found.keys()].sort()).toEqual([contract, letter, unread].sort());
    expect(found.get(letter)).toBeUndefined();
    expect(found.get(unread)).toBeUndefined();
    const quotes = quotesOf(found.get(contract) ?? []);
    expect(quotes).toHaveLength(1);
    expect(quotes[0]).toContain('see the [termination] clause on');

    // A word found in the name and another in the text: the text's word is quoted.
    expect(quotesOf((await snippets('acme clause')).get(contract) ?? [])[0]).toContain('[clause]');
  });

  it('gives up to 3 short quotes, each holding a matched word', async () => {
    const id = await calls.add({ title: 'Lease' });
    const filler =
      'the tenant pays the rent on the first day of each month and keeps the flat tidy';
    const paragraphs = ['harbour', 'Harbours', 'harbourmaster', 'harbour', 'harbour'].map(
      (word, at) => `${filler} near the ${word} gate number ${String(at)}. ${filler}.`,
    );
    await calls.putText(id, paragraphs.join('\n'));

    const snippet = (await snippets('harb')).get(id) ?? [];
    expect(snippet).toHaveLength(3);
    for (const { parts: quote } of snippet) {
      expect(quote.filter((part) => part.match).map((part) => part.text.toLowerCase())).toEqual(
        expect.arrayContaining([expect.stringMatching(/^harbour/)]),
      );
      expect(
        quote
          .map((part) => part.text)
          .join('')
          .split(' ').length,
      ).toBeLessThan(30);
    }
  });

  it('marks where text was left out before or after a quote, never at the start or end of the text', async () => {
    const short = await calls.add({ title: 'Note' });
    await calls.putText(short, 'Termination clause');
    const filler = 'the tenant pays the rent on the first day of each month';
    const middle = await calls.add({ title: 'Lease' });
    await calls.putText(middle, `${filler} and the termination clause applies. ${filler}.`);
    const start = await calls.add({ title: 'Letter' });
    await calls.putText(start, `Termination of the lease: ${filler} and ${filler}.`);
    const end = await calls.add({ title: 'Memo' });
    await calls.putText(end, `${filler} and ${filler}, until termination.`);

    const found = await snippets('termination');
    expect(quotesOf(found.get(short) ?? [])).toEqual(['[Termination] clause']);
    expect(quotesOf(found.get(middle) ?? [])[0]).toMatch(/^… .*\[termination\] clause.* …$/);
    expect(quotesOf(found.get(start) ?? [])[0]).toMatch(/^\[Termination\] of the lease.* …$/);
    expect(quotesOf(found.get(end) ?? [])[0]).toMatch(/^… .*until \[termination\]$/);
  });

  it('quotes only the first 100,000 characters, though a word past them still finds the document', async () => {
    const id = await calls.add({ title: 'Long report' });
    await calls.putText(id, `early words ${'more words '.repeat(9_100)}zeppelin`);

    // Found by its text with nothing to quote: an empty snippet, not none.
    const found = await snippets('zeppelin');
    expect([...found.keys()]).toEqual([id]);
    expect(found.get(id)).toEqual([]);
    expect(quotesOf((await snippets('early')).get(id) ?? [])).toEqual([
      expect.stringMatching(/^\[early\] words .* …$/),
    ]);
  });

  it('answers marker-like characters and markup in the file as plain text', async () => {
    const id = await calls.add({ title: 'Page' });
    await calls.putText(
      id,
      'Look \u0001here\u0002 at the <b>termination</b> <script>alert(1)</script> clause.',
    );

    const [quote] = quotesOf((await snippets('termination')).get(id) ?? []);
    expect(quote).toContain('here at the <b>[termination]</b> <script>alert(1)</script> clause');
  });

  it("names each cell of a CSV row by its column, from the file's header row, a whole row with nothing left out", async () => {
    const customers = await calls.add({ title: 'Customers', mimeType: 'text/csv' });
    await calls.putText(
      customers,
      'Company,Contact,City\nAcme Corp,Jürgen Müller,München\n"Globex, Inc",Hank Scorpio,Cypress Creek\n',
    );
    const cities = await calls.add({ title: 'Cities', mimeType: 'text/csv' });
    await calls.putText(cities, 'Town;Country\nMünchen;Germany\nCypress Creek;USA\n');

    expect(quotesOf((await snippets('muller')).get(customers) ?? [])).toEqual([
      'Company: Acme Corp · Contact: Jürgen [Müller] · City: München',
    ]);
    expect(quotesOf((await snippets('cypress')).get(cities) ?? [])).toEqual([
      'Town: [Cypress] Creek · Country: USA',
    ]);
    expect([...(await snippets('company')).keys()]).toEqual([customers]);
  });
});
