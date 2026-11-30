import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addHrPeople, fileInto, type HrPeople, makeHrFolders } from '../testing/hidden-hr.js';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// "HR" is limited to Sara and "HR/Payroll" follows it; "Sales" is open. Ali is outside HR. Every
// document's file text mentions the salary.
describe('GET /api/v1/search, as people outside a limited folder and on it see it', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof searchCalls>;
  let people: HrPeople;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = searchCalls(harness);
    people = await addHrPeople(harness);
  });

  beforeEach(async () => {
    await harness.reset();
    const { hr, payroll, sales } = await makeHrFolders(harness, people);
    const day = (n: number) => `2026-10-${String(n).padStart(2, '0')}T09:00:00Z`;
    const placed: [string, string | null][] = [
      ['Top', null],
      ['HR contract', hr],
      ['Sales plan', sales],
      ['HR review', hr],
      ['Payslip', payroll],
      ['Sales report', sales],
      ['HR letter', hr],
    ];
    const ids = await calls.addAll(
      placed.map(([title], at) => ({ title, createdAt: day(at + 1) })),
    );
    for (const [at, [title, folder]] of placed.entries()) {
      const id = String(ids[at]);
      await calls.putText(id, `The salary in ${title} is set out below.`);
      if (folder !== null) await fileInto(harness.databaseUrl, folder, [id]);
    }
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Every page of searching `words` as `cookie`, `limit` a page: each result's title and quotes. */
  async function pages(cookie: string, words: string, limit: number) {
    const seen: { title: unknown; quoted: string }[][] = [];
    let cursor: string | null | undefined = null;
    do {
      const after: string = cursor === null ? '' : `&cursor=${cursor}`;
      const { status, body } = await calls.search(
        `q=${encodeURIComponent(words)}&limit=${String(limit)}${after}`,
        cookie,
      );
      expect(status).toBe(200);
      seen.push(
        (body.items ?? []).map((item) => ({
          title: item.title,
          quoted: JSON.stringify(item.snippet ?? null),
        })),
      );
      cursor = body.nextCursor;
    } while (cursor);
    return seen;
  }

  const titles = (found: { title: unknown }[][]) =>
    found.map((page) => page.map(({ title }) => title));

  /** How many results each page holds, and every title found, A to Z. */
  const shape = (found: { title: unknown }[][]) => ({
    sizes: found.map((page) => page.length),
    titles: titles(found).flat().map(String).sort(),
  });

  it('never finds a hidden document for Ali, every page still full', async () => {
    expect(shape(await pages(people.cookies.ali, 'salary', 2))).toEqual({
      sizes: [2, 1],
      titles: ['Sales plan', 'Sales report', 'Top'],
    });
  });

  it('never quotes the file text of a hidden document to Ali', async () => {
    const found = (await pages(people.cookies.ali, 'salary', 100)).flat();

    expect(found.map(({ quoted }) => quoted).join(' ')).toContain('Sales report');
    for (const { quoted } of found) expect(quoted).not.toMatch(/HR|Payslip/);
  });

  it('finds nothing for Ali by words only hidden documents hold', async () => {
    expect(titles(await pages(people.cookies.ali, 'payslip', 2))).toEqual([[]]);
    expect(titles(await pages(people.cookies.ali, 'HR', 2))).toEqual([[]]);
  });

  it.each([['sara'], ['admin'], ['owner']] as const)(
    'finds and quotes every document for %s',
    async (who) => {
      const found = await pages(people.cookies[who], 'salary', 3);

      expect(shape(found)).toEqual({
        sizes: [3, 3, 1],
        titles: [
          'HR contract',
          'HR letter',
          'HR review',
          'Payslip',
          'Sales plan',
          'Sales report',
          'Top',
        ],
      });
      expect(
        found
          .flat()
          .map(({ quoted }) => quoted)
          .join(' '),
      ).toContain('HR letter');
    },
  );

  describe('with "Sales report" limited to Sara', () => {
    beforeEach(async () => {
      await harness.sql(
        `with limited as (update documents set limited = true where title = 'Sales report'
                          returning id)
         insert into document_people (document_id, membership_id, level)
         select id, $1, 'view' from limited`,
        [people.sara.membershipId],
      );
    });

    it('never finds or quotes it for Ali, every page still full', async () => {
      const found = await pages(people.cookies.ali, 'salary', 1);

      expect(shape(found)).toEqual({ sizes: [1, 1], titles: ['Sales plan', 'Top'] });
      for (const { quoted } of found.flat()) expect(quoted).not.toMatch(/report/);
      expect(titles(await pages(people.cookies.ali, 'report', 2))).toEqual([[]]);
    });

    it.each([['sara'], ['admin']] as const)('still finds and quotes it for %s', async (who) => {
      const found = (await pages(people.cookies[who], 'report', 2)).flat();

      expect(found.map(({ title }) => title)).toEqual(['Sales report']);
      expect(found[0]?.quoted).toContain('salary in Sales');
    });
  });
});
