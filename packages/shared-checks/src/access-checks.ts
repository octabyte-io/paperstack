// The rules of who sees what the test environment copies exactly, checked through the real
// api-client: people's roles, limited folders and documents answering as missing ones to whoever
// they leave out (a plugin always), left out of every list and count, and the refusals of naming
// people and of moves that would change who sees something.
import { expect } from 'vitest';

import { type CheckGroup, type Organization, unique } from './check.js';
import { textFile, upload } from './files.js';
import { addPerson } from './people.js';
import { expectProblem, refusalOf } from './problems.js';

/** A tag of the check's own on a new document, so lists and counts can be read for it alone. */
async function taggedUpload({ person }: Organization, name: string) {
  const tag = await person.tags.create({ body: { name: unique('Private') } });
  const document = await upload(person, name);
  await person.documents.addTag({ path: { id: document.id, tagId: tag.id } });
  return { document, tag };
}

const people: CheckGroup = {
  name: 'people',
  checks: [
    {
      name: 'let a Viewer read and download, and refuse their upload and edit with 403 not_allowed',
      run: async (organization) => {
        const { id } = await upload(organization.person, 'Invoice.txt');
        const viewer = await addPerson(organization, 'viewer');

        const seen = await viewer.ps.documents.get({ path: { id } });
        const me = await viewer.ps.me.get();
        const uploaded = await refusalOf(
          viewer.ps.documents.upload({ body: { file: textFile('Mine.txt') } }),
        );
        const edited = await refusalOf(
          viewer.ps.documents.update({ path: { id }, body: { title: 'Mine' } }),
        );

        expect(seen.level).toBe('download');
        expect(me).toMatchObject({
          membership: { role: 'viewer' },
          can: ['documents.view', 'documents.download'],
          topLevel: 'download',
        });
        expectProblem(uploaded, 403, 'not_allowed');
        expectProblem(edited, 403, 'not_allowed');
      },
    },
  ],
};

const limited: CheckGroup = {
  name: 'limited documents and folders',
  checks: [
    {
      name: 'answer a plugin a limited document as missing, and leave it out of its lists and counts',
      pluginScopes: ['documents:read'],
      run: async (organization) => {
        const { document, tag } = await taggedUpload(organization, 'Salary.txt');
        await organization.person.access.setDocumentLimited({
          path: { id: document.id },
          body: { limited: true },
        });
        const { plugin } = organization;

        const refused = await refusalOf(plugin.documents.get({ path: { id: document.id } }));
        const listed = await plugin.documents.list({ query: { tag: [tag.id] } });
        const tags = await plugin.tags.list({ query: { name: tag.name } });
        const seen = await organization.person.documents.get({ path: { id: document.id } });

        expectProblem(refused, 404, 'document_not_found');
        expect(listed.items).toEqual([]);
        expect(tags.items.map((item) => item.documentCount)).toEqual([0]);
        expect(seen).toMatchObject({ limited: true, pluginsCanSee: false });
      },
    },
    {
      name: 'answer a plugin a limited folder and what is in it as missing',
      pluginScopes: ['documents:read'],
      run: async (organization) => {
        const { person, plugin } = organization;
        const folder = await person.folders.create({
          body: { name: unique('HR'), parentId: null },
        });
        const inner = await person.folders.create({
          body: { name: 'Reviews', parentId: folder.id },
        });
        const { id } = await upload(person, 'Review.txt');
        await person.documents.update({ path: { id }, body: { folderId: inner.id } });
        await person.access.setFolderLimited({ path: { id: folder.id }, body: { limited: true } });

        const document = await refusalOf(plugin.documents.get({ path: { id } }));
        const listed = await refusalOf(plugin.documents.list({ query: { folder: inner.id } }));
        const folders = (await plugin.folders.list()).items.map((item) => item.id);

        expectProblem(document, 404, 'document_not_found');
        expectProblem(listed, 404, 'folder_not_found');
        expect(folders).not.toContain(folder.id);
        expect(folders).not.toContain(inner.id);
      },
    },
    {
      name: 'show a limited document only to the people it names, at most at their level there',
      run: async (organization) => {
        const named = await addPerson(organization, 'member');
        const other = await addPerson(organization, 'member');
        const { id } = await upload(organization.person, 'Contract.txt');
        await organization.person.access.setDocumentLimited({
          path: { id },
          body: { limited: true, people: [{ userId: named.user.id, level: 'view' }] },
        });

        const seen = await named.ps.documents.get({ path: { id } });
        const edited = await refusalOf(
          named.ps.documents.update({ path: { id }, body: { title: 'Mine' } }),
        );
        const missing = await refusalOf(other.ps.documents.get({ path: { id } }));
        const access = await organization.person.access.getDocument({ path: { id } });

        expect(seen.level).toBe('view');
        expectProblem(edited, 403, 'level_too_low');
        expectProblem(missing, 404, 'document_not_found');
        expect(access.people).toEqual([{ user: named.user, level: 'view', savedLevel: 'view' }]);
      },
    },
    {
      name: 'refuse naming people on a document as the real api refuses it',
      run: async (organization) => {
        const { person } = organization;
        const viewer = await addPerson(organization, 'viewer');
        const admin = await addPerson(organization, 'admin');
        const { id } = await upload(person, 'Contract.txt');
        const name = (userId: string, level: 'view' | 'edit') =>
          refusalOf(person.access.setDocumentPerson({ path: { id, userId }, body: { level } }));

        const notLimited = await name(viewer.user.id, 'view');
        await person.access.setDocumentLimited({ path: { id }, body: { limited: true } });
        const aboveRole = await name(viewer.user.id, 'edit');
        const everyLevel = await name(admin.user.id, 'view');
        const unknown = await name(crypto.randomUUID(), 'view');

        expectProblem(notLimited, 409, 'document_not_limited');
        expectProblem(aboveRole, 422, 'level_above_folder');
        expectProblem(everyLevel, 409, 'always_every_level');
        expectProblem(unknown, 404, 'user_not_found');
      },
    },
    {
      name: 'show a limited folder only to the people it names, and refuse naming one who can’t see the folder above',
      run: async (organization) => {
        const { person } = organization;
        const named = await addPerson(organization, 'member');
        const other = await addPerson(organization, 'member');
        const folder = await person.folders.create({
          body: { name: unique('Board'), parentId: null },
        });
        const inner = await person.folders.create({
          body: { name: 'Minutes', parentId: folder.id },
        });
        await person.access.setFolderLimited({ path: { id: folder.id }, body: { limited: true } });
        await person.access.setFolderPerson({
          path: { id: folder.id, userId: named.user.id },
          body: { level: 'edit' },
        });

        const seen = (await named.ps.folders.list()).items.filter((item) =>
          [folder.id, inner.id].includes(item.id),
        );
        const hidden = (await other.ps.folders.list()).items.map((item) => item.id);
        const refused = await refusalOf(
          person.access.setFolderPerson({
            path: { id: inner.id, userId: other.user.id },
            body: { level: 'view' },
          }),
        );

        expect(seen.map((item) => item.level)).toEqual(['edit', 'edit']);
        expect(hidden).not.toContain(folder.id);
        expectProblem(refused, 409, 'cannot_see_parent');
      },
    },
    {
      name: 'refuse a move that would take people off a limited document, unless trimAccess is sent',
      run: async (organization) => {
        const { person } = organization;
        const member = await addPerson(organization, 'member');
        const folder = await person.folders.create({
          body: { name: unique('Locked'), parentId: null },
        });
        await person.access.setFolderLimited({ path: { id: folder.id }, body: { limited: true } });
        const { id } = await upload(person, 'Contract.txt');
        await person.access.setDocumentLimited({
          path: { id },
          body: { limited: true, people: [{ userId: member.user.id, level: 'view' }] },
        });

        const refused = await refusalOf(
          person.documents.update({ path: { id }, body: { folderId: folder.id } }),
        );
        await person.documents.update({
          path: { id },
          body: { folderId: folder.id, trimAccess: true },
        });

        expectProblem(refused, 409, 'people_would_lose_access', {
          losingAccess: [{ id, title: 'Contract', people: [member.user] }],
        });
        expect((await person.access.getDocument({ path: { id } })).people).toEqual([]);
      },
    },
    {
      name: 'refuse a Member a move that would let more people see a document',
      run: async (organization) => {
        const { person } = organization;
        const member = await addPerson(organization, 'member');
        const folder = await person.folders.create({
          body: { name: unique('Team'), parentId: null },
        });
        await person.access.setFolderLimited({ path: { id: folder.id }, body: { limited: true } });
        await person.access.setFolderPerson({
          path: { id: folder.id, userId: member.user.id },
          body: { level: 'delete' },
        });
        const { id } = await upload(person, 'Plan.txt');
        await person.documents.update({ path: { id }, body: { folderId: folder.id } });

        const refused = await refusalOf(
          member.ps.documents.update({ path: { id }, body: { folderId: null } }),
        );

        expectProblem(refused, 403, 'more_people_would_see');
      },
    },
  ],
};

export const accessChecks: readonly CheckGroup[] = [people, limited];
