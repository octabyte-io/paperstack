import { callApi, limitFolder } from './folder-access.js';
import { queryTestDatabase } from './postgres.js';
import { addPerson, signIn } from './users.js';

/** What the limited-folder tests need of the harness. */
interface Harness {
  url: string;
  cookie: string;
  databaseUrl: string;
  owner: { organizationId: string; userId: string };
}

/** Who looks at "HR" in the limited-folder tests, each signed in. */
export interface HrPeople {
  /** Sara Khan, a Member on HR's list. */
  sara: Awaited<ReturnType<typeof addPerson>>;
  cookies: Record<'owner' | 'admin' | 'sara' | 'ali', string>;
}

/**
 * Adds Ada, an Admin, Sara, a Member who will be on HR's list, and Ali, a Member outside it, to the
 * harness's organization, and signs each in.
 */
export async function addHrPeople(harness: Harness): Promise<HrPeople> {
  const person = (role: 'admin' | 'member', name: string, email: string) =>
    addPerson(harness.databaseUrl, harness.owner.organizationId, role, { name, email });
  const admin = await person('admin', 'Ada Admin', 'ada@example.com');
  const sara = await person('member', 'Sara Khan', 'sara@example.com');
  const ali = await person('member', 'Ali Raza', 'ali@example.com');
  return {
    sara,
    cookies: {
      owner: harness.cookie,
      admin: await signIn(harness.url, admin),
      sara: await signIn(harness.url, sara),
      ali: await signIn(harness.url, ali),
    },
  };
}

/** The folders of the limited-folder tests, by id. */
export interface HrFolders {
  hr: string;
  payroll: string;
  sales: string;
}

/**
 * Makes "HR" limited to Sara, "HR/Payroll" following it, and the open "Sales", through the api as
 * the owner, and answers their ids.
 */
export async function makeHrFolders(harness: Harness, people: HrPeople): Promise<HrFolders> {
  const make = async (name: string, parentId: string | null) => {
    const answer = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name,
      parentId,
    });
    if (answer.status !== 201) throw new Error(`Making ${name} answered ${String(answer.status)}`);
    return (JSON.parse(answer.text) as { id: string }).id;
  };
  const hr = await make('HR', null);
  const payroll = await make('Payroll', hr);
  const sales = await make('Sales', null);
  await limitFolder(harness.url, harness.cookie, hr, [people.sara.userId]);
  return { hr, payroll, sales };
}

/** Puts the documents `ids` into folder `folderId` straight in the database. */
export async function fileInto(
  databaseUrl: string,
  folderId: string,
  ids: readonly string[],
): Promise<void> {
  await queryTestDatabase(databaseUrl, `update documents set folder_id = $1 where id = any($2)`, [
    folderId,
    ids,
  ]);
}
