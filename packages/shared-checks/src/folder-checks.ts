// The rules of folders the test environment copies exactly, checked through the real api-client:
// names, places and depth, moving a document between folders, and deleting a folder with what is
// inside it, every number from the shared limits.
import { folderDepthMax, folderNameMaxLength } from '@paperstack/limits';
import { expect } from 'vitest';

import { type CheckGroup, unique } from './check.js';
import { upload } from './files.js';
import { addPerson } from './people.js';
import { expectProblem, fieldErrors, refusalOf } from './problems.js';

export const folderChecks: CheckGroup = {
  name: 'folders',
  checks: [
    {
      name: 'refuse a name a folder in the same place has, ignoring case, with 409 folder_name_taken',
      run: async ({ person }) => {
        const name = unique('Invoices');
        const first = await person.folders.create({ body: { name, parentId: null } });
        const inside = await person.folders.create({ body: { name, parentId: first.id } });

        const refused = await refusalOf(
          person.folders.create({ body: { name: ` ${name.toUpperCase()} `, parentId: null } }),
        );

        expect(inside).toMatchObject({ parentId: first.id, name, limited: false, level: 'manage' });
        expectProblem(refused, 409, 'folder_name_taken', { folder: first });
      },
    },
    {
      name: 'refuse a name with a slash or past the shared limit with 400 validation_failed',
      run: async ({ person }) => {
        const slash = await refusalOf(
          person.folders.create({ body: { name: 'Bills/2026', parentId: null } }),
        );
        const long = await refusalOf(
          person.folders.create({
            body: { name: 'x'.repeat(folderNameMaxLength + 1), parentId: null },
          }),
        );

        expectProblem(
          slash,
          400,
          'validation_failed',
          fieldErrors(['name', "Can't contain / or control characters."]),
        );
        expectProblem(
          long,
          400,
          'validation_failed',
          fieldErrors(['name', `Must be at most ${String(folderNameMaxLength)} characters.`]),
        );
      },
    },
    {
      name: 'answer an unknown or malformed folder id with 404 folder_not_found',
      run: async ({ person }) => {
        for (const id of [crypto.randomUUID(), 'not-an-id']) {
          expectProblem(
            await refusalOf(person.folders.delete({ path: { id } })),
            404,
            'folder_not_found',
          );
          expectProblem(
            await refusalOf(person.documents.list({ query: { folder: id } })),
            404,
            'folder_not_found',
          );
        }
      },
    },
    {
      name: 'stop at the shared depth with 409 folder_too_deep, and refuse a folder inside itself',
      run: async ({ person }) => {
        const top = await person.folders.create({ body: { name: unique('Deep'), parentId: null } });
        let deepest = top;
        for (let depth = 2; depth <= folderDepthMax; depth += 1) {
          deepest = await person.folders.create({
            body: { name: `Level ${String(depth)}`, parentId: deepest.id },
          });
        }

        const tooDeep = await refusalOf(
          person.folders.create({ body: { name: 'One more', parentId: deepest.id } }),
        );
        const itself = await refusalOf(
          person.folders.update({ path: { id: top.id }, body: { parentId: deepest.id } }),
        );

        expectProblem(tooDeep, 409, 'folder_too_deep');
        expectProblem(itself, 409, 'folder_inside_itself');
      },
    },
    {
      name: 'move a document into a folder, counting and listing it there',
      run: async ({ person }) => {
        const folder = await person.folders.create({
          body: { name: unique('Receipts'), parentId: null },
        });
        const { id } = await upload(person, 'Receipt.txt');

        const moved = await person.documents.update({
          path: { id },
          body: { folderId: folder.id },
        });
        const listed = await person.documents.list({ query: { folder: folder.id } });
        const folders = await person.folders.list();

        expect(moved.folder).toEqual({ id: folder.id, name: folder.name });
        expect(listed.items.map((document) => document.id)).toEqual([id]);
        expect(folders.items.find((item) => item.id === folder.id)?.documentCount).toBe(1);
      },
    },
    {
      name: 'upload straight into a folder, and rename and move it with what it holds',
      run: async ({ person }) => {
        const outer = await person.folders.create({
          body: { name: unique('2026'), parentId: null },
        });
        const folder = await person.folders.create({
          body: { name: unique('Bills'), parentId: null },
        });
        const uploaded = await person.documents.upload({
          query: { folder: folder.id },
          body: { file: new File([crypto.randomUUID()], 'Bill.txt', { type: 'text/plain' }) },
        });
        const name = unique('Paid bills');

        const changed = await person.folders.update({
          path: { id: folder.id },
          body: { name, parentId: outer.id },
        });

        expect(uploaded.folder).toEqual({ id: folder.id, name: folder.name });
        expect(changed).toMatchObject({
          id: folder.id,
          name,
          parentId: outer.id,
          documentCount: 1,
        });
        expect((await person.documents.get({ path: { id: uploaded.id } })).folder).toEqual({
          id: folder.id,
          name,
        });
      },
    },
    {
      name: 'delete a folder with the folders inside, moving its documents to the trash',
      run: async ({ person }) => {
        const folder = await person.folders.create({
          body: { name: unique('Old'), parentId: null },
        });
        const inner = await person.folders.create({ body: { name: 'Older', parentId: folder.id } });
        const { id } = await upload(person, 'Old receipt.txt');
        await person.documents.update({ path: { id }, body: { folderId: inner.id } });

        await person.folders.delete({ path: { id: folder.id } });

        const ids = (await person.folders.list()).items.map((item) => item.id);
        expect(ids).not.toContain(folder.id);
        expect(ids).not.toContain(inner.id);
        expectProblem(
          await refusalOf(person.documents.get({ path: { id } })),
          404,
          'document_not_found',
        );
        await person.trash.restoreDocument({ path: { id } });
        expect((await person.documents.get({ path: { id } })).folder).toBeNull();
      },
    },
    {
      name: 'let a Member make a folder but refuse a Viewer with 403 not_allowed',
      run: async (organization) => {
        const member = await addPerson(organization, 'member');
        const viewer = await addPerson(organization, 'viewer');

        const made = await member.ps.folders.create({
          body: { name: unique('Mine'), parentId: null },
        });
        const refused = await refusalOf(
          viewer.ps.folders.create({ body: { name: unique('Mine'), parentId: null } }),
        );

        expect(made.level).toBe('delete');
        expectProblem(refused, 403, 'not_allowed');
      },
    },
  ],
};
