// One normal "it works" case per public operation the test environment answers: the call goes
// through, and its answer fits the shape the public file promises for that operation.
import type { Organization } from './check.js';
import { unique } from './check.js';
import { drained, textFile, upload } from './files.js';
import { fieldNormalCases } from './field-normal-cases.js';
import { placeNormalCases } from './place-normal-cases.js';
import { teamNormalCases } from './team-normal-cases.js';

/** One operation's normal case: makes the call, and gives back what the api-client answered. */
export interface NormalCase {
  readonly operation: string;
  /** The scopes the organization's plugin is approved for; none unless given. */
  readonly pluginScopes?: readonly string[];
  run(organization: Organization): Promise<unknown>;
}

/** A document and a tag of the check's own, the tag on the document. */
async function taggedDocument({ person }: Organization) {
  const document = await upload(person, 'Invoice.txt');
  const tag = await person.tags.create({ body: { name: unique('Paid') } });
  await person.documents.addTag({ path: { id: document.id, tagId: tag.id } });
  return { document, tag };
}

/** A document of the check's own with a second version, its first version `Invoice.txt`. */
async function versionedDocument({ person }: Organization) {
  const { id } = await upload(person, 'Invoice.txt');
  await person.versions.add({ path: { id }, body: { file: textFile('Invoice v2.txt') } });
  return id;
}

const versionCases: readonly NormalCase[] = [
  {
    operation: 'addDocumentVersion',
    run: async ({ person }) => {
      const { id } = await upload(person, 'Invoice.txt');
      const file = textFile('Invoice v2.txt');
      return person.versions.add({ path: { id }, body: { file, changeNote: 'Signed' } });
    },
  },
  {
    operation: 'listDocumentVersions',
    run: async (organization) =>
      organization.person.versions.list({ path: { id: await versionedDocument(organization) } }),
  },
  {
    operation: 'restoreDocumentVersion',
    run: async (organization) => {
      const id = await versionedDocument(organization);
      return organization.person.versions.restore({ path: { id, number: '1' } });
    },
  },
  {
    operation: 'downloadDocument',
    run: async ({ person }) => {
      const { id } = await upload(person, 'Invoice.txt');
      return drained(await person.documents.download({ path: { id } }));
    },
  },
  {
    operation: 'previewDocument',
    run: async ({ person }) => {
      const { id } = await upload(person, 'Invoice.txt');
      return drained(await person.documents.preview({ path: { id } }));
    },
  },
  {
    operation: 'downloadDocumentVersion',
    run: async (organization) => {
      const id = await versionedDocument(organization);
      const path = { id, number: '1' };
      return drained(await organization.person.versions.download({ path }));
    },
  },
  {
    operation: 'previewDocumentVersion',
    run: async (organization) => {
      const id = await versionedDocument(organization);
      const path = { id, number: '1' };
      return drained(await organization.person.versions.preview({ path }));
    },
  },
  {
    operation: 'getDocumentVersionThumbnail',
    run: async (organization) => {
      const { id } = await upload(organization.person, 'Invoice.txt');
      await organization.makeThumbnail(id, 1);
      const path = { id, number: '1' };
      return drained(await organization.person.versions.getThumbnail({ path }));
    },
  },
  {
    operation: 'getDocumentText',
    run: async ({ person }) => {
      const { id } = await upload(person, 'Invoice.txt');
      return person.documents.getText({ path: { id } });
    },
  },
  {
    operation: 'getDocumentVersionText',
    run: async (organization) => {
      const id = await versionedDocument(organization);
      return organization.person.versions.getText({ path: { id, number: '1' } });
    },
  },
  {
    operation: 'setPluginText',
    pluginScopes: ['documents:write'],
    run: async ({ person, plugin }) => {
      const { id } = await upload(person, 'Receipt.txt');
      return plugin.versions.setPluginText({
        path: { id, number: '1' },
        body: { text: 'Paid at Starbucks' },
      });
    },
  },
  { operation: 'getMe', run: ({ person }) => person.me.get() },
];

export const normalCases: readonly NormalCase[] = [
  ...versionCases,
  ...placeNormalCases,
  ...fieldNormalCases,
  ...teamNormalCases,
  { operation: 'uploadDocument', run: ({ person }) => upload(person, 'Invoice.txt') },
  {
    operation: 'getDocument',
    run: async ({ person }) => {
      const { id } = await upload(person, 'Invoice.txt');
      return person.documents.get({ path: { id } });
    },
  },
  {
    operation: 'listDocuments',
    run: async (organization) => {
      const { tag } = await taggedDocument(organization);
      return organization.person.documents.list({ query: { tag: [tag.id] } });
    },
  },
  {
    operation: 'updateDocument',
    run: async ({ person }) => {
      const { id } = await upload(person, 'Invoice.txt');
      return person.documents.update({ path: { id }, body: { title: 'March invoice' } });
    },
  },
  {
    operation: 'addDocumentTag',
    run: async ({ person }) => {
      const { id } = await upload(person, 'Invoice.txt');
      const tag = await person.tags.create({ body: { name: unique('Paid'), color: 'green' } });
      return person.documents.addTag({ path: { id, tagId: tag.id } });
    },
  },
  {
    operation: 'removeDocumentTag',
    run: async (organization) => {
      const { document, tag } = await taggedDocument(organization);
      return organization.person.documents.removeTag({
        path: { id: document.id, tagId: tag.id },
      });
    },
  },
  {
    operation: 'changeTagsOnDocuments',
    run: async (organization) => {
      const { document, tag } = await taggedDocument(organization);
      return organization.person.documents.changeTags({
        body: { documentIds: [document.id], remove: [tag.id] },
      });
    },
  },
  {
    operation: 'listTags',
    run: async ({ person }) => {
      const name = unique('Paid');
      await person.tags.create({ body: { name } });
      return person.tags.list({ query: { q: name } });
    },
  },
  {
    operation: 'createTag',
    run: ({ person }) => person.tags.create({ body: { name: unique('Paid'), color: 'green' } }),
  },
  {
    operation: 'updateTag',
    run: async ({ person }) => {
      const { id } = await person.tags.create({ body: { name: unique('Paid') } });
      return person.tags.update({ path: { id }, body: { name: unique('Settled') } });
    },
  },
  {
    operation: 'deleteTag',
    run: async ({ person }) => {
      const { id } = await person.tags.create({ body: { name: unique('Paid') } });
      return person.tags.delete({ path: { id } });
    },
  },
];
