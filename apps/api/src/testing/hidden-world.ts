import { valueCalls } from './fields.js';
import { callApi, limitDocument, limitFolder } from './folder-access.js';
import { putInTrash } from './documents.js';
import { sample } from './samples.js';
import { searchCalls } from './search.js';
import { putThumbnail } from './thumbnails.js';
import { filePart, type startUploadHarness } from './upload-harness.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/**
 * What the hidden walk's organization holds, by id. "HR" is limited to Sara, who manages it, and
 * holds "Payroll"; "Sales" is open; "Contracts" is open too, naming Sara with Manage access, and
 * holds "Salary agreement", limited to Sara.
 */
export interface HiddenWorld {
  hr: string;
  payroll: string;
  sales: string;
  /** "Contract" in HR: two versions, a thumbnail, the "Salary" tag and values in every field. */
  hrDocument: string;
  /** "Offer" in Payroll, like "Contract". */
  offerDocument: string;
  /** "Payslip", in Payroll and in the trash. */
  trashedDocument: string;
  /** "Bonus", in HR and in the trash. */
  bonusDocument: string;
  /** "Sales" in Sales, with the same file, tag and values as "Contract". */
  salesDocument: string;
  /** "Top", at the top, with the same file. */
  topDocument: string;
  /** "Flyer", at the top and in the trash. */
  flyerDocument: string;
  contracts: string;
  /** "Lease" in Contracts, following it. */
  leaseDocument: string;
  /** "Salary agreement" in Contracts, limited to Sara (Manage access), like "Contract". */
  salaryDocument: string;
  /** "Salary copy" in Contracts, limited to Sara like "Salary agreement", in the trash. */
  salaryCopyDocument: string;
  /** The "Salary" tag. */
  tag: string;
  /** The text field "Notes", the user field "Owner" and the multi-select "Kind" with "Private". */
  notes: string;
  owner: string;
  kind: string;
  option: string;
  /** The fingerprint of the file every PNG document holds. */
  sha256: string;
  /** Sara, on HR's list with Manage access, by user id. */
  saraUserId: string;
  /** The audit entries about HR, anything in it, or Sara's limited documents, by id. */
  hiddenEntries: string[];
}

/** Empties the harness's organization and builds the hidden walk's world in it as the owner. */
export async function buildHiddenWorld(harness: Harness, saraUserId: string): Promise<HiddenWorld> {
  await harness.reset();
  const values = valueCalls(harness);
  const make = async (path: string, body: unknown) => {
    const answer = await callApi(harness.url, harness.cookie, 'POST', path, body);
    if (answer.status !== 201) throw new Error(`POST ${path} answered ${String(answer.status)}`);
    return (JSON.parse(answer.text) as { id: string }).id;
  };
  const upload = async (name: string, folderId: string | null, type = 'image/png') => {
    const body = type === 'image/png' ? await sample('png') : 'An old flyer';
    const answer = await harness.upload(
      [filePart(name, body, type)],
      folderId === null ? '' : `?folder=${folderId}`,
    );
    if (answer.status !== 201)
      throw new Error(`Uploading ${name} answered ${String(answer.status)}`);
    return String(answer.body.id);
  };

  const hr = await make('/api/v1/folders', { name: 'HR', parentId: null });
  const payroll = await make('/api/v1/folders', { name: 'Payroll', parentId: hr });
  const sales = await make('/api/v1/folders', { name: 'Sales', parentId: null });
  const contracts = await make('/api/v1/folders', { name: 'Contracts', parentId: null });
  const topDocument = await upload('Top.png', null);
  const flyerDocument = await upload('Flyer.txt', null, 'text/plain');
  const salesDocument = await upload('Sales.png', sales);
  const hrDocument = await upload('Contract.png', hr);
  const offerDocument = await upload('Offer.png', payroll);
  const trashedDocument = await upload('Payslip.png', payroll);
  const bonusDocument = await upload('Bonus.png', hr);
  const leaseDocument = await upload('Lease.png', contracts);
  const salaryDocument = await upload('Salary agreement.png', contracts);
  const salaryCopyDocument = await upload('Salary copy.png', contracts);
  for (const id of [hrDocument, offerDocument, salaryDocument]) {
    const second = await harness.addVersion(id, [
      filePart('v2.png', await sample('png'), 'image/png'),
    ]);
    if (second.status !== 201)
      throw new Error(`Adding a version answered ${String(second.status)}`);
  }
  await putThumbnail(harness, hrDocument);
  await putThumbnail(harness, offerDocument);
  await putThumbnail(harness, salaryDocument);

  const tag = await make('/api/v1/tags', { name: 'Salary' });
  const notes = await values.addField('Notes', 'text');
  const owner = await values.addField('Owner', 'user');
  const kind = await values.addField('Kind', 'multi_select');
  const option = await values.addOption(kind, 'Private');
  const search = searchCalls(harness);
  for (const id of [hrDocument, offerDocument, salaryDocument, salesDocument]) {
    await callApi(harness.url, harness.cookie, 'PUT', `/api/v1/documents/${id}/tags/${tag}`);
    await values.set(id, notes, 'Read the salary note');
    await values.set(id, owner, [saraUserId]);
    await values.tick('PUT', id, kind, option);
  }
  for (const id of [hrDocument, offerDocument, salaryDocument]) {
    await search.putText(id, 'The salary in the contract.', 1);
    await search.putText(id, 'The salary in the contract.', 2);
  }
  await search.putText(salesDocument, 'The salary in the sales plan.');
  await limitFolder(harness.url, harness.cookie, hr, [saraUserId], 'manage');
  const saraPeople = `/api/v1/folders/${contracts}/access/people/${saraUserId}`;
  await callApi(harness.url, harness.cookie, 'PUT', saraPeople, { level: 'manage' });
  for (const id of [salaryDocument, salaryCopyDocument])
    await limitDocument(harness.url, harness.cookie, id, [{ userId: saraUserId, level: 'manage' }]);
  await putInTrash(
    harness.databaseUrl,
    [trashedDocument, bonusDocument, flyerDocument, salaryCopyDocument],
    harness.owner,
    '2026-10-01T09:00:00Z',
  );

  const [row] = await harness.sql(
    'select sha256 from document_versions where document_id = $1 and version_number = 1',
    [topDocument],
  );
  const hiddenIds = [
    hr,
    payroll,
    hrDocument,
    offerDocument,
    trashedDocument,
    bonusDocument,
    salaryDocument,
    salaryCopyDocument,
  ];
  const hiddenEntries = await harness.sql(
    'select id from audit_entries where subject_id = any($1) order by id',
    [hiddenIds],
  );
  return {
    hr,
    payroll,
    sales,
    hrDocument,
    offerDocument,
    trashedDocument,
    bonusDocument,
    salesDocument,
    topDocument,
    flyerDocument,
    contracts,
    leaseDocument,
    salaryDocument,
    salaryCopyDocument,
    tag,
    notes,
    owner,
    kind,
    option,
    sha256: String(row?.sha256),
    saraUserId,
    hiddenEntries: hiddenEntries.map(({ id }) => String(id)),
  };
}

/**
 * What gives HR or Sara's limited documents away in an answer: their folders' and documents' ids,
 * names and titles.
 */
export function hrMarks(world: HiddenWorld): string[] {
  return [
    world.hr,
    world.payroll,
    world.hrDocument,
    world.offerDocument,
    world.trashedDocument,
    world.bonusDocument,
    world.salaryDocument,
    world.salaryCopyDocument,
    'Salary agreement',
    'Salary copy',
    '"HR"',
    'Payroll',
    '"Contract"',
    'Contract.png',
    'Offer',
    'Payslip',
    'Bonus',
  ];
}

/**
 * Everything a hidden write could have changed: documents, versions, folders and their lists,
 * tags, field values, the audit log and the stored files.
 */
export async function worldState(harness: Harness): Promise<unknown> {
  const [rows] = await harness.sql(
    `select (select json_agg(d order by id) from documents d) as documents,
            (select json_agg(v order by id) from document_versions v) as versions,
            (select json_agg(f order by id) from folders f) as folders,
            (select json_agg(p order by folder_id, membership_id) from folder_people p) as people,
            (select json_agg(p order by document_id, membership_id) from document_people p)
              as "documentPeople",
            (select json_agg(t order by document_id, tag_id) from document_tags t) as tags,
            (select json_agg(t order by document_id) from document_text_values t) as texts,
            (select json_agg(u order by document_id, user_id) from document_user_values u) as users,
            (select json_agg(s order by document_id) from document_select_values s) as picks,
            (select count(*)::int from audit_entries) as entries`,
  );
  return { rows, stored: await harness.storedKeys() };
}
