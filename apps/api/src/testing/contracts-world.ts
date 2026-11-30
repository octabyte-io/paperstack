import type { FolderLevel } from '../database/schema/index.js';
import { callApi, limitFolder, type RawAnswer } from './folder-access.js';
import { filePart, type startUploadHarness } from './upload-harness.js';
import { addPerson, signIn } from './users.js';

// The document access tests' organization: who is in it and the folders and documents they look at.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Someone in the document access tests, signed in. */
interface Teammate {
  userId: string;
  membershipId: string;
  email: string;
  password: string;
  cookie: string;
  /** As the access read names them. */
  user: { id: string; name: string; deactivated: boolean };
}

/**
 * The people of the document access tests: Ada an Admin; the Members Sara (Manage access on
 * Contracts), Omar (Can edit there), Lena (Can view there) and Ali (named nowhere, so at the
 * Default level, Can delete); and Vic, a Viewer named nowhere.
 */
export type ContractsPeople = Record<'ada' | 'sara' | 'omar' | 'lena' | 'ali' | 'vic', Teammate>;

/** Adds the document access tests' people to the harness's organization and signs each in. */
export async function addContractsPeople(harness: Harness): Promise<ContractsPeople> {
  const person = async (role: 'admin' | 'member' | 'viewer', name: string): Promise<Teammate> => {
    const email = `${name.split(' ')[0]?.toLowerCase() ?? ''}@example.com`;
    const added = await addPerson(harness.databaseUrl, harness.owner.organizationId, role, {
      name,
      email,
    });
    return {
      ...added,
      cookie: await signIn(harness.url, added),
      user: { id: added.userId, name, deactivated: false },
    };
  };
  return {
    ada: await person('admin', 'Ada Admin'),
    sara: await person('member', 'Sara Khan'),
    omar: await person('member', 'Omar Haddad'),
    lena: await person('member', 'Lena Weber'),
    ali: await person('member', 'Ali Raza'),
    vic: await person('viewer', 'Vic Viewer'),
  };
}

/** The document access tests' folders and documents, by id. */
export interface ContractsWorld {
  /** Open, naming Sara (Manage access), Omar (Can edit) and Lena (Can view). */
  contracts: string;
  /** Limited to Sara (Can delete). */
  hr: string;
  /** "Salary agreement" in Contracts, following it. */
  salary: string;
  /** "Payslip" in HR. */
  payslip: string;
  /** "Handbook" at the top. */
  handbook: string;
}

/** The levels Contracts names people with. */
const contractsLevels: [keyof ContractsPeople, FolderLevel][] = [
  ['sara', 'manage'],
  ['omar', 'edit'],
  ['lena', 'view'],
];

/** Empties the harness's organization and builds the document access tests' world in it. */
export async function buildContractsWorld(
  harness: Harness,
  people: ContractsPeople,
): Promise<ContractsWorld> {
  await harness.reset();
  const folder = async (name: string) => {
    const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name,
      parentId: null,
    });
    return (JSON.parse(made.text) as { id: string }).id;
  };
  const upload = async (name: string, folderId?: string) => {
    const answer = await harness.upload(
      [filePart(name, `The text of ${name}`, 'text/plain')],
      folderId === undefined ? '' : `?folder=${folderId}`,
    );
    return String(answer.body.id);
  };
  const contracts = await folder('Contracts');
  const hr = await folder('HR');
  for (const [who, level] of contractsLevels) {
    await nameOn(harness, contracts, people[who].userId, level);
  }
  await limitFolder(harness.url, harness.cookie, hr, [people.sara.userId]);
  return {
    contracts,
    hr,
    salary: await upload('Salary agreement.txt', contracts),
    payslip: await upload('Payslip.txt', hr),
    handbook: await upload('Handbook.txt'),
  };
}

/** Names user `userId` on folder `folderId` at `level` through the api, as the Owner. */
export async function nameOn(
  harness: Harness,
  folderId: string,
  userId: string,
  level: FolderLevel,
): Promise<void> {
  const path = `/api/v1/folders/${folderId}/access/people/${userId}`;
  const named = await callApi(harness.url, harness.cookie, 'PUT', path, { level });
  if (named.status !== 200) throw new Error(`Naming answered ${String(named.status)}`);
}

/** The calls of document `id`'s access endpoints, each as `cookie` (the Owner when left out). */
export function documentAccessCalls(harness: Harness) {
  const access = (id: string) => `/api/v1/documents/${id}/access`;
  return {
    read: (id: string, cookie = harness.cookie) => callApi(harness.url, cookie, 'GET', access(id)),
    setLimited: (id: string, body: unknown, cookie = harness.cookie) =>
      callApi(harness.url, cookie, 'PUT', `${access(id)}/limited`, body),
    name: (id: string, userId: string, level: unknown, cookie = harness.cookie) =>
      callApi(harness.url, cookie, 'PUT', `${access(id)}/people/${userId}`, { level }),
    unname: (id: string, userId: string, cookie = harness.cookie) =>
      callApi(harness.url, cookie, 'DELETE', `${access(id)}/people/${userId}`),
    /** Document `id` as `cookie`'s holder gets it. */
    document: (id: string, cookie = harness.cookie) =>
      callApi(harness.url, cookie, 'GET', `/api/v1/documents/${id}`),
  };
}

/** An answer with its body read as JSON. */
export const json = (answer: RawAnswer) => ({
  status: answer.status,
  body: JSON.parse(answer.text) as Record<string, unknown>,
});
