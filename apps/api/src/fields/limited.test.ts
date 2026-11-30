import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments } from '../testing/documents.js';
import { callApi } from '../testing/folder-access.js';
import { addHrPeople, fileInto, type HrPeople, makeHrFolders } from '../testing/hidden-hr.js';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// "HR" is limited to Sara and "HR/Payroll" follows it; "Sales" is open. Ali is outside HR.
// "Notes" (text) is filled on the HR, Payroll and Sales documents; "Kind" (select) has "Payslip"
// chosen on the Payroll and Sales documents and "Secret" only on the HR one.
describe('field and option document counts, as people outside a limited folder and on it see them', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let people: HrPeople;
  let kind: string;
  let payslip: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    people = await addHrPeople(harness);
  });

  beforeEach(async () => {
    await harness.reset();
    const { hr, payroll, sales } = await makeHrFolders(harness, people);
    const [inHr, inPayroll, inSales] = await addDocuments(harness.databaseUrl, harness.owner, 3);
    await fileInto(harness.databaseUrl, hr, [String(inHr)]);
    await fileInto(harness.databaseUrl, payroll, [String(inPayroll)]);
    await fileInto(harness.databaseUrl, sales, [String(inSales)]);
    const calls = searchCalls(harness);
    const notes = await calls.field('Notes', 'text');
    kind = await calls.field('Kind', 'select');
    payslip = await calls.option(kind, 'Payslip');
    const secret = await calls.option(kind, 'Secret');
    for (const id of [inHr, inPayroll, inSales].map(String)) await calls.setValue(id, notes, 'Hi');
    await calls.setValue(String(inHr), kind, secret);
    await calls.setValue(String(inPayroll), kind, payslip);
    await calls.setValue(String(inSales), kind, payslip);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** The fields as `cookie` lists them: each name and count, with its options' names and counts. */
  async function counts(cookie: string) {
    const answer = await callApi(harness.url, cookie, 'GET', '/api/v1/fields');
    expect(answer.status).toBe(200);
    const { items } = JSON.parse(answer.text) as {
      items: {
        name: string;
        documentCount: number;
        options?: { name: string; documentCount: number }[];
      }[];
    };
    return items.map(({ name, documentCount, options }) => ({
      name,
      documentCount,
      options: options?.map((option) => [option.name, option.documentCount]),
    }));
  }

  it('counts for Ali only the documents he can see, keeping every field, option and name', async () => {
    expect(await counts(people.cookies.ali)).toEqual([
      { name: 'Notes', documentCount: 1, options: undefined },
      {
        name: 'Kind',
        documentCount: 1,
        options: [
          ['Payslip', 1],
          ['Secret', 0],
        ],
      },
    ]);
  });

  it.each([['sara'], ['admin'], ['owner']] as const)(
    'counts every document in use for %s',
    async (who) => {
      expect(await counts(people.cookies[who])).toEqual([
        { name: 'Notes', documentCount: 3, options: undefined },
        {
          name: 'Kind',
          documentCount: 3,
          options: [
            ['Payslip', 2],
            ['Secret', 1],
          ],
        },
      ]);
    },
  );

  it('answers the full counts to an Admin changing a field or an option', async () => {
    const field = await callApi(
      harness.url,
      people.cookies.admin,
      'PATCH',
      `/api/v1/fields/${kind}`,
      {
        name: 'Type',
      },
    );
    const option = await callApi(
      harness.url,
      people.cookies.admin,
      'PATCH',
      `/api/v1/fields/${kind}/options/${payslip}`,
      { name: 'Slip' },
    );

    expect(JSON.parse(field.text)).toMatchObject({ name: 'Type', documentCount: 3 });
    expect(JSON.parse(option.text)).toMatchObject({ name: 'Slip', documentCount: 2 });
  });
});
