import { type FolderLevel, folderLevels, type MembershipRole } from '../database/schema/index.js';
import type { AdminsAsMembers } from './admins-as-members.js';
import { putInTrash } from './documents.js';
import { valueCalls } from './fields.js';
import { callApi } from './folder-access.js';
import { sample } from './samples.js';
import { putThumbnail } from './thumbnails.js';
import { filePart, type startUploadHarness } from './upload-harness.js';
import { addPerson, signIn } from './users.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/**
 * The people of the level tests, signed in: one Member named on "Finance" at each level (`at`, by
 * level), Ali, a Member named nowhere, and Vic, a Viewer named nowhere.
 */
export interface LevelPeople {
  at: Record<FolderLevel, { membershipId: string; cookie: string }>;
  ali: { membershipId: string; userId: string; cookie: string };
  vic: { membershipId: string; cookie: string };
}

/** Adds a person named `name` with `role` to the harness's organization and signs them in. */
async function person(harness: Harness, role: MembershipRole, name: string) {
  const email = `${name.toLowerCase().replaceAll(' ', '.')}@example.com`;
  const added = await addPerson(harness.databaseUrl, harness.owner.organizationId, role, {
    name,
    email,
  });
  return {
    membershipId: added.membershipId,
    userId: added.userId,
    cookie: await signIn(harness.url, added),
  };
}

/** Adds the level tests' people to the harness's organization and signs each in. */
export async function addLevelPeople(harness: Harness): Promise<LevelPeople> {
  const at = {} as LevelPeople['at'];
  for (const level of folderLevels)
    at[level] = await person(harness, 'member', `Member at ${level}`);
  return {
    at,
    ali: await person(harness, 'member', 'Ali Raza'),
    vic: await person(harness, 'viewer', 'Vic Viewer'),
  };
}

/**
 * Adds one Admin per level ("Admin at <level>", by level) to the harness's organization, signs each
 * in and has `sight` treat them as Members, so their saved levels count: for walking what only the
 * Owner and Admins may do, such as deleting a folder. Name them with `nameAt`.
 */
export async function addLevelAdmins(
  harness: Harness,
  sight: AdminsAsMembers,
): Promise<LevelPeople['at']> {
  const at = {} as LevelPeople['at'];
  for (const level of folderLevels) {
    at[level] = await person(harness, 'admin', `Admin at ${level}`);
    sight.asMembers.add(at[level].membershipId);
  }
  return at;
}

/** What the level tests' organization holds, by id. "Finance" is open and names each Member at their level. */
export interface FinanceWorld {
  finance: string;
  /**
   * "Invoice" in Finance: two versions (PNG), each with a thumbnail, the "Paid" tag, a "Notes"
   * value and "Kind" ticked "Bill".
   */
  invoice: string;
  /** "Old invoice", in Finance and in the trash. */
  oldInvoice: string;
  /** "Receipt", at the top. */
  receipt: string;
  /** The "Paid" tag. */
  tag: string;
  /** The text field "Notes" and the multi-select "Kind" with "Bill". */
  notes: string;
  kind: string;
  option: string;
}

/**
 * Empties the harness's organization and builds the level tests' world in it as the owner: "Finance"
 * with "Invoice" and "Old invoice" (trashed), "Receipt" at the top, the tag and fields, naming each of `people.at` at their level (straight in the database: naming
 * someone on an open folder keeps their level without limiting it).
 */
export async function buildFinanceWorld(
  harness: Harness,
  people: LevelPeople,
): Promise<FinanceWorld> {
  await harness.reset();
  const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
    name: 'Finance',
    parentId: null,
  });
  if (made.status !== 201) throw new Error(`Making Finance answered ${String(made.status)}`);
  const finance = (JSON.parse(made.text) as { id: string }).id;
  const png = filePart('Invoice.png', await sample('png'), 'image/png');
  const upload = async (name: string, query: string) => {
    const uploaded = await harness.upload(
      [filePart(name, await sample('png'), 'image/png')],
      query,
    );
    if (uploaded.status !== 201) throw new Error(`Uploading answered ${String(uploaded.status)}`);
    return String(uploaded.body.id);
  };
  const invoice = await upload('Invoice.png', `?folder=${finance}`);
  const oldInvoice = await upload('Old invoice.png', `?folder=${finance}`);
  const receipt = await upload('Receipt.png', '');
  await putInTrash(harness.databaseUrl, [oldInvoice], harness.owner, '2026-10-01T09:00:00Z');
  const second = await harness.addVersion(invoice, [png]);
  if (second.status !== 201) throw new Error(`Adding a version answered ${String(second.status)}`);
  await putThumbnail(harness, invoice, 1);
  await putThumbnail(harness, invoice, 2);
  const tagged = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/tags', {
    name: 'Paid',
  });
  const tag = (JSON.parse(tagged.text) as { id: string }).id;
  await callApi(harness.url, harness.cookie, 'PUT', `/api/v1/documents/${invoice}/tags/${tag}`);
  const values = valueCalls(harness);
  const notes = await values.addField('Notes', 'text');
  const kind = await values.addField('Kind', 'multi_select');
  const option = await values.addOption(kind, 'Bill');
  await values.set(invoice, notes, 'Paid in October');
  await values.tick('PUT', invoice, kind, option);
  for (const level of folderLevels) {
    await nameAt(harness, finance, people.at[level].membershipId, level);
  }
  return { finance, invoice, oldInvoice, receipt, tag, notes, kind, option };
}

/** Names membership `membershipId` on folder `folderId` at `level`, straight in the database. */
export async function nameAt(
  harness: Harness,
  folderId: string,
  membershipId: string,
  level: FolderLevel,
): Promise<void> {
  await harness.sql(
    `insert into folder_people (folder_id, membership_id, level) values ($1, $2, $3)
     on conflict (folder_id, membership_id) do update set level = excluded.level`,
    [folderId, membershipId, level],
  );
}
