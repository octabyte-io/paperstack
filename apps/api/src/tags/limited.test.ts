import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { callApi } from '../testing/folder-access.js';
import { addHrPeople, fileInto, type HrPeople, makeHrFolders } from '../testing/hidden-hr.js';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// "HR" is limited to Sara and "HR/Payroll" follows it; "Sales" is open. Ali is outside HR.
// "Salary" is on two HR documents, one in Payroll, one in Sales and one Sales document in the trash;
// "Sales" on a document at the top and one in Sales; "Secret" on one HR document only.
describe('tag document counts, as people outside a limited folder and on it see them', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let people: HrPeople;

  beforeAll(async () => {
    harness = await startUploadHarness();
    people = await addHrPeople(harness);
  });

  beforeEach(async () => {
    await harness.reset();
    const { hr, payroll, sales } = await makeHrFolders(harness, people);
    const [top = '', inSales = '', trashed = '', hrOne = '', hrTwo = '', inPayroll = ''] =
      await addDocuments(harness.databaseUrl, harness.owner, 6);
    await fileInto(harness.databaseUrl, sales, [inSales, trashed]);
    await fileInto(harness.databaseUrl, hr, [hrOne, hrTwo]);
    await fileInto(harness.databaseUrl, payroll, [inPayroll]);
    await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-10-01T09:00:00Z');
    const calls = searchCalls(harness);
    await calls.tag('Salary', [hrOne, hrTwo, inPayroll, inSales, trashed]);
    await calls.tag('Sales', [top, inSales]);
    await calls.tag('Secret', [hrOne]);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Every page of `GET /api/v1/tags` with `query`, one tag a page, as `[name, documentCount]`. */
  async function counts(cookie: string, query = ''): Promise<[string, number][]> {
    const seen: [string, number][] = [];
    let cursor: string | null = null;
    do {
      const after: string = cursor === null ? '' : `&cursor=${cursor}`;
      const answer = await callApi(
        harness.url,
        cookie,
        'GET',
        `/api/v1/tags?limit=1${query}${after}`,
      );
      expect(answer.status).toBe(200);
      const page = JSON.parse(answer.text) as {
        items: { name: string; documentCount: number }[];
        nextCursor: string | null;
      };
      expect(page.items).toHaveLength(1);
      seen.push(
        ...page.items.map(({ name, documentCount }): [string, number] => [name, documentCount]),
      );
      cursor = page.nextCursor;
    } while (cursor !== null);
    return seen;
  }

  it('counts for Ali only the documents he can see, keeping every tag and its name', async () => {
    expect(await counts(people.cookies.ali)).toEqual([
      ['Salary', 1],
      ['Sales', 2],
      ['Secret', 0],
    ]);
  });

  it('sorts by most used by the counts Ali sees, every page full', async () => {
    expect(await counts(people.cookies.ali, '&sort=most_used')).toEqual([
      ['Sales', 2],
      ['Salary', 1],
      ['Secret', 0],
    ]);
  });

  it.each([['sara'], ['admin'], ['owner']] as const)(
    'counts every document in use for %s',
    async (who) => {
      expect(await counts(people.cookies[who], '&sort=most_used')).toEqual([
        ['Salary', 4],
        ['Sales', 2],
        ['Secret', 1],
      ]);
    },
  );

  it("carries Ali's count on the tag a name he tries to create clashes with", async () => {
    const answer = await callApi(harness.url, people.cookies.ali, 'POST', '/api/v1/tags', {
      name: 'salary',
    });

    expect(answer.status).toBe(409);
    expect(JSON.parse(answer.text)).toMatchObject({
      code: 'tag_name_taken',
      tag: { name: 'Salary', documentCount: 1 },
    });
  });
});
