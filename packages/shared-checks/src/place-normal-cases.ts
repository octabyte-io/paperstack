// The normal cases of where documents are and who sees them: the trash, folders, and access to a
// folder or a single document.
import { type Organization, unique } from './check.js';
import { upload } from './files.js';
import type { NormalCase } from './normal-cases.js';
import { addPerson } from './people.js';

/** A document of the check's own, moved to the trash. */
async function trashedDocument({ person }: Organization) {
  const { id } = await upload(person, 'Old invoice.txt');
  await person.documents.moveToTrash({ path: { id } });
  return id;
}

/** A folder of the check's own, at the top. */
const newFolder = ({ person }: Organization) =>
  person.folders.create({ body: { name: unique('Invoices'), parentId: null } });

/** A limited document of the check's own, naming a new Member at View. */
async function limitedDocument(organization: Organization) {
  const member = await addPerson(organization, 'member');
  const { id } = await upload(organization.person, 'Contract.txt');
  await organization.person.access.setDocumentLimited({
    path: { id },
    body: { limited: true, people: [{ userId: member.user.id, level: 'view' }] },
  });
  return { id, member };
}

const trashCases: readonly NormalCase[] = [
  {
    operation: 'moveDocumentToTrash',
    run: async ({ person }) => {
      const { id } = await upload(person, 'Old invoice.txt');
      return person.documents.moveToTrash({ path: { id } });
    },
  },
  {
    operation: 'listTrash',
    run: async (organization) => {
      await trashedDocument(organization);
      return organization.person.trash.list({ query: { limit: 1 } });
    },
  },
  {
    operation: 'restoreDocument',
    run: async (organization) => {
      const id = await trashedDocument(organization);
      return organization.person.trash.restoreDocument({ path: { id } });
    },
  },
  {
    operation: 'deleteDocumentForGood',
    run: async (organization) => {
      const id = await trashedDocument(organization);
      return organization.person.trash.deleteDocumentForGood({ path: { id } });
    },
  },
  {
    operation: 'emptyTrash',
    run: async (organization) => {
      await trashedDocument(organization);
      return organization.person.trash.empty();
    },
  },
];

const folderCases: readonly NormalCase[] = [
  {
    operation: 'listFolders',
    run: async (organization) => {
      await newFolder(organization);
      return organization.person.folders.list();
    },
  },
  { operation: 'createFolder', run: newFolder },
  {
    operation: 'updateFolder',
    run: async (organization) => {
      const { id } = await newFolder(organization);
      return organization.person.folders.update({
        path: { id },
        body: { name: unique('Paid invoices') },
      });
    },
  },
  {
    operation: 'deleteFolder',
    run: async (organization) => {
      const { id } = await newFolder(organization);
      return organization.person.folders.delete({ path: { id } });
    },
  },
];

const accessCases: readonly NormalCase[] = [
  {
    operation: 'getDocumentAccess',
    run: async (organization) => {
      const { id } = await limitedDocument(organization);
      return organization.person.access.getDocument({ path: { id } });
    },
  },
  {
    operation: 'setDocumentAccessLimited',
    run: async ({ person }) => {
      const { id } = await upload(person, 'Contract.txt');
      return person.access.setDocumentLimited({ path: { id }, body: { limited: true } });
    },
  },
  {
    operation: 'setDocumentAccessPerson',
    run: async (organization) => {
      const { id, member } = await limitedDocument(organization);
      return organization.person.access.setDocumentPerson({
        path: { id, userId: member.user.id },
        body: { level: 'edit' },
      });
    },
  },
  {
    operation: 'removeDocumentAccessPerson',
    run: async (organization) => {
      const { id, member } = await limitedDocument(organization);
      return organization.person.access.removeDocumentPerson({
        path: { id, userId: member.user.id },
      });
    },
  },
  {
    operation: 'getFolderAccess',
    run: async (organization) => {
      const { id } = await newFolder(organization);
      return organization.person.access.getFolder({ path: { id } });
    },
  },
  {
    operation: 'setFolderAccessLimited',
    run: async (organization) => {
      const { id } = await newFolder(organization);
      return organization.person.access.setFolderLimited({
        path: { id },
        body: { limited: true },
      });
    },
  },
  {
    operation: 'setFolderAccessPerson',
    run: async (organization) => {
      const { id } = await newFolder(organization);
      const member = await addPerson(organization, 'member');
      return organization.person.access.setFolderPerson({
        path: { id, userId: member.user.id },
        body: { level: 'upload' },
      });
    },
  },
  {
    operation: 'removeFolderAccessPerson',
    run: async (organization) => {
      const { id } = await newFolder(organization);
      const member = await addPerson(organization, 'member');
      const path = { id, userId: member.user.id };
      await organization.person.access.setFolderPerson({ path, body: { level: 'upload' } });
      return organization.person.access.removeFolderPerson({ path });
    },
  },
];

export const placeNormalCases: readonly NormalCase[] = [
  ...trashCases,
  ...folderCases,
  ...accessCases,
];
