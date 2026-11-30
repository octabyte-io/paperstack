import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addOtherOrganization, putInTrash } from '../testing/documents.js';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/search: what a search finds', () => {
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

  it('finds a word in the file name, the title or the description', async () => {
    const inFileName = await calls.add({ title: 'Scan', fileName: 'lease.pdf' });
    const inTitle = await calls.add({ title: 'Office lease', fileName: 'scan_0042.pdf' });
    const inDescription = await calls.add({ title: 'Scan', description: 'The new lease' });
    await calls.add({ title: 'Invoice' });

    expect(await found('lease')).toEqual([inFileName, inTitle, inDescription].sort());
  });

  it('finds a word inside a longer word', async () => {
    const contract = await calls.add({ title: 'Signed contract' });
    const payslip = await calls.add({ title: 'Gehaltsabrechnung März' });
    const scan = await calls.add({ title: 'Scan', fileName: 'scan_20240905.jpg' });

    expect(await found('tract')).toEqual([contract]);
    expect(await found('rechnung')).toEqual([payslip]);
    expect(await found('2024')).toEqual([scan]);
  });

  it('needs every word to match, in any order, each in any field', async () => {
    const signed = await calls.add({ title: 'Signed Contract 2024' });
    const split = await calls.add({ title: 'Contract', description: 'Renewed in 2024' });
    await calls.add({ title: 'Contract 2023' });
    await calls.add({ title: 'Invoice 2024' });

    expect(await found('2024 contract')).toEqual([signed, split].sort());
    expect(await found('contract 2024 signed')).toEqual([signed]);
  });

  it('counts punctuation as a space, in the search words and in the names', async () => {
    const contract = await calls.add({ title: 'Contract 2024' });
    const report = await calls.add({ title: 'Q1 report' });
    const dashed = await calls.add({ title: 'Scan', fileName: 'Q2-report_final.pdf' });

    expect(await found('contract-2024')).toEqual([contract]);
    expect(await found('Q1-report')).toEqual([report]);
    expect(await found('q2 report final')).toEqual([dashed]);
    expect(await found('"contract", (2024)!')).toEqual([contract]);
    expect(await found('report_final')).toEqual([dashed]);
  });

  it('ignores upper and lower case and accents', async () => {
    const menu = await calls.add({ title: 'Café menu', fileName: 'Café menu.pdf' });
    const contract = await calls.add({ title: 'CONTRACT' });

    expect(await found('cafe')).toEqual([menu]);
    expect(await found('CAFÉ')).toEqual([menu]);
    expect(await found('Cafè MENU')).toEqual([menu]);
    expect(await found('contract')).toEqual([contract]);
    expect(await found('Contract')).toEqual([contract]);
  });

  it('finds a Chinese or Japanese name by part of it', async () => {
    const chinese = await calls.add({ title: '2024年度税务报告' });
    const japanese = await calls.add({ title: '請求書（東京オフィス）' });

    expect(await found('税务')).toEqual([chinese]);
    expect(await found('東京')).toEqual([japanese]);
    expect(await found('請求書 オフィス')).toEqual([japanese]);
  });

  it('counts short words like Q1, 7 and 税', async () => {
    const q1 = await calls.add({ title: 'Q1 numbers' });
    const seven = await calls.add({ title: 'Room 7 keys' });
    const tax = await calls.add({ title: '税金' });
    await calls.add({ title: 'Q2 numbers' });

    expect(await found('Q1')).toEqual([q1]);
    expect(await found('7')).toEqual([seven]);
    expect(await found('税')).toEqual([tax]);
  });

  it('leaves out documents in the trash', async () => {
    const kept = await calls.add({ title: 'Kept contract' });
    const trashed = await calls.add({ title: 'Trashed contract' });
    await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-10-02T09:00:00Z');

    expect(await found('contract')).toEqual([kept]);
  });

  it("leaves out older versions' names, searching only the current ones", async () => {
    const id = await calls.add({ title: 'Invoice', fileName: 'contract.pdf' });
    // Version 2 renames the document's file: the document keeps only its current file name.
    await harness.sql(
      `insert into document_versions (document_id, organization_id, version_number, file_name,
                                      storage_key, mime_type, size_bytes, sha256, created_by)
       select id, organization_id, 2, 'invoice.pdf', 'v2-key', 'application/pdf', 10,
              '${'b'.repeat(64)}', created_by
       from documents where id = $1`,
      [id],
    );
    await harness.sql(`update documents set file_name = 'invoice.pdf' where id = $1`, [id]);

    expect(await found('contract')).toEqual([]);
    expect(await found('invoice')).toEqual([id]);
  });

  it('finds a renamed document by its new name only', async () => {
    const id = await calls.add({ title: 'Draft', fileName: 'scan.pdf' });
    const edit = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Lease agreement', description: 'Signed in Zürich' }),
    });
    expect(edit.status).toBe(200);

    expect(await found('lease zurich')).toEqual([id]);
    expect(await found('draft')).toEqual([]);
  });

  it("leaves out another organization's documents", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    const ours = await calls.add({ title: 'Our contract' });
    await calls.add({ title: 'Their contract' }, other);

    expect(await found('contract')).toEqual([ours]);
  });

  it('answers each result as the same document item as the documents list', async () => {
    await calls.add({
      title: 'Contract',
      description: 'Signed',
      createdAt: '2026-10-02T09:00:00Z',
    });
    await calls.add({ title: 'Contract renewal', createdAt: '2026-10-01T09:00:00Z' });
    const list = await fetch(`${harness.url}/api/v1/documents`, {
      headers: { cookie: harness.cookie },
    });

    const { status, body } = await calls.search('q=contract');
    const { items, nextCursor } = body;

    expect(status).toBe(200);
    expect({ items, nextCursor }).toEqual(await list.json());
  });
});
