import { filePart, type startUploadHarness } from './upload-harness.js';
import { addPerson } from './users.js';
import { type Call, newEmail, type Params } from './walk-calls.js';

// The recording walk's calls of the folder and document access endpoints, and of folder and
// document moves that trim a limited folder's or a limited document's people with access: what
// each makes, straight in the database.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Puts a folder (limited when `limited`) in `parentId` straight into the database; answers its id. */
async function addFolder(
  harness: Harness,
  name: string,
  { limited = false, parentId = null }: { limited?: boolean; parentId?: string | null } = {},
): Promise<string> {
  const [folder] = await harness.sql(
    `insert into folders (organization_id, name, limited, parent_id, created_by)
     values ($1, $3, $4, $5, $2) returning id::text`,
    [harness.owner.organizationId, harness.owner.userId, name, limited, parentId],
  );
  return String(folder?.id);
}

/** A new Member, named on each of `folderIds`; answers their user and membership ids. */
async function namedOn(harness: Harness, folderIds: readonly string[]) {
  const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
    email: newEmail(),
  });
  for (const folderId of folderIds) {
    await harness.sql(
      `insert into folder_people (folder_id, membership_id, level) values ($1, $2, 'delete')`,
      [folderId, person.membershipId],
    );
  }
  return person;
}

/** A document, Salary, in folder `folderId`, limited to `membershipId` at Can edit; answers its id. */
async function limitedDocumentIn(
  harness: Harness,
  folderId: string,
  membershipId: string,
): Promise<string> {
  const uploaded = await harness.upload([filePart('Salary.txt', 'A salary', 'text/plain')]);
  const id = String(uploaded.body.id);
  await harness.sql('update documents set folder_id = $2, limited = true where id = $1', [
    id,
    folderId,
  ]);
  await harness.sql(
    `insert into document_people (document_id, membership_id, level) values ($1, $2, 'edit')`,
    [id, membershipId],
  );
  return id;
}

/**
 * A limited folder, HR: the path's `:id`, and `:userId` a new Member, who may be named on it (and
 * isn't yet).
 */
const limitedFolder = async (harness: Harness): Promise<Params> => ({
  id: await addFolder(harness, 'HR', { limited: true }),
  userId: (await namedOn(harness, [])).userId,
});

/** A limited folder, HR: the path's `:id`, and `:userId` a new Member named on it at Can delete. */
async function namedHere(harness: Harness): Promise<Params> {
  const id = await addFolder(harness, 'HR', { limited: true });
  return { id, userId: (await namedOn(harness, [id])).userId };
}

/**
 * An open folder, Board, holding Minutes, limited to a Member, and a document limited to them:
 * limiting Board takes them off both.
 */
async function openHoldingLimited(harness: Harness): Promise<Params> {
  const id = await addFolder(harness, 'Board');
  const person = await namedOn(harness, [
    await addFolder(harness, 'Minutes', { limited: true, parentId: id }),
  ]);
  await limitedDocumentIn(harness, id, person.membershipId);
  return { id };
}

/**
 * HR, limited to a Member, holding Payroll limited to them too and a document limited to them: the
 * path's `:id` (HR) and `:userId` (the Member), whose removal also takes them off Payroll and the
 * document.
 */
async function nestedNamed(harness: Harness): Promise<Params> {
  const id = await addFolder(harness, 'HR', { limited: true });
  const payroll = await addFolder(harness, 'Payroll', { limited: true, parentId: id });
  const person = await namedOn(harness, [id, payroll]);
  await limitedDocumentIn(harness, id, person.membershipId);
  return { id, userId: person.userId };
}

/** The recording walk's calls of the folder access endpoints. */
export const accessWalk: Record<string, Call | Call[]> = {
  'PUT /api/v1/folders/:id/access/limited': [
    { prepare: limitedFolder, body: { limited: false }, badBody: { limited: 'yes' } },
    { prepare: openHoldingLimited, body: { limited: true } },
  ],
  'PUT /api/v1/folders/:id/access/people/:userId': [
    { prepare: limitedFolder, body: { level: 'delete' }, badBody: { level: 'owner' } },
    { prepare: namedHere, body: { level: 'view' } },
    // The level they have already: nothing changes, so nothing is written or sent.
    { prepare: namedHere, body: { level: 'delete' } },
  ],
  'DELETE /api/v1/folders/:id/access/people/:userId': { prepare: nestedNamed },
};

/**
 * A document at the top, limited when `limited`: the path's `:id`, and `:userId` a new Member,
 * named on it at Can view when `named`.
 */
const aDocument =
  ({ limited, named }: { limited: boolean; named: boolean }) =>
  async (harness: Harness): Promise<Params> => {
    const uploaded = await harness.upload([filePart('Lease.txt', 'A lease', 'text/plain')]);
    const id = String(uploaded.body.id);
    const person = await namedOn(harness, []);
    await harness.sql('update documents set limited = $2 where id = $1', [id, limited]);
    if (named) {
      await harness.sql(
        `insert into document_people (document_id, membership_id, level) values ($1, $2, 'view')`,
        [id, person.membershipId],
      );
    }
    return { id, userId: person.userId };
  };

/** The recording walk's calls of the document access endpoints. */
export const documentAccessWalk: Record<string, Call | Call[]> = {
  'PUT /api/v1/documents/:id/access/limited': [
    {
      prepare: aDocument({ limited: false, named: false }),
      bodyOf: ({ userId }) => ({ limited: true, people: [{ userId, level: 'view' }] }),
      badBody: { limited: 'yes' },
    },
    { prepare: aDocument({ limited: true, named: true }), body: { limited: false } },
  ],
  'PUT /api/v1/documents/:id/access/people/:userId': [
    {
      prepare: aDocument({ limited: true, named: false }),
      body: { level: 'view' },
      badBody: { level: 'owner' },
    },
    { prepare: aDocument({ limited: true, named: true }), body: { level: 'edit' } },
    // The level they have already: nothing changes, so nothing is written or sent.
    { prepare: aDocument({ limited: true, named: true }), body: { level: 'view' } },
  ],
  'DELETE /api/v1/documents/:id/access/people/:userId': {
    prepare: aDocument({ limited: true, named: true }),
  },
};

/**
 * A move of Minutes, limited to a Member, into HR, limited to nobody: it takes the Member off
 * Minutes.
 */
export const trimmingMove: Call = {
  prepare: async (harness) => {
    const id = await addFolder(harness, 'Minutes', { limited: true });
    await namedOn(harness, [id]);
    return { id, parentId: await addFolder(harness, 'HR', { limited: true }) };
  },
  bodyOf: ({ parentId }) => ({ parentId }),
};

/**
 * A move of Contracts, open and holding a document limited to a Member, into HR, limited to
 * nobody: it takes the Member off the document.
 */
export const documentTrimmingMove: Call = {
  prepare: async (harness) => {
    const id = await addFolder(harness, 'Contracts');
    await limitedDocumentIn(harness, id, (await namedOn(harness, [])).membershipId);
    return { id, parentId: await addFolder(harness, 'HR', { limited: true }) };
  },
  bodyOf: ({ parentId }) => ({ parentId, trimAccess: true }),
};

/**
 * A move of a document limited to a Member, in the open folder Contracts, into HR, limited to
 * nobody: it takes the Member off the document.
 */
export const trimmingDocumentMove: Call = {
  prepare: async (harness) => {
    const contracts = await addFolder(harness, 'Contracts');
    const person = await namedOn(harness, []);
    return {
      id: await limitedDocumentIn(harness, contracts, person.membershipId),
      folderId: await addFolder(harness, 'HR', { limited: true }),
    };
  },
  bodyOf: ({ folderId }) => ({ folderId, trimAccess: true }),
};
