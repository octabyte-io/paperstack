// The rules of versions and the trash the test environment copies exactly, checked through the
// real api-client: a new version on top, a restore copying an older one, the duplicate check
// across versions and the trash, and a trashed document missing until it is restored.
import { expect } from 'vitest';

import type { CheckGroup } from './check.js';
import { textFile, textOf, upload } from './files.js';
import { addPerson } from './people.js';
import { expectProblem, refusalOf } from './problems.js';

const versions: CheckGroup = {
  name: 'versions',
  checks: [
    {
      name: 'add a version on top, the document taking its extension, and list them newest first',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Invoice.txt');
        const file = new File(['%PDF-1.7 signed'], 'Signed.PDF', { type: 'application/pdf' });

        const added = await person.versions.add({
          path: { id },
          body: { file, changeNote: '  Signed by both  ' },
        });
        const listed = await person.versions.list({ path: { id } });

        expect(added).toMatchObject({
          versionNumber: 2,
          fileName: 'Invoice.pdf',
          title: 'Invoice',
          mimeType: 'application/pdf',
        });
        expect(
          listed.items.map(({ number, changeNote, restoredFrom }) => ({
            number,
            changeNote,
            restoredFrom,
          })),
        ).toEqual([
          { number: 2, changeNote: 'Signed by both', restoredFrom: null },
          { number: 1, changeNote: '', restoredFrom: null },
        ]);
      },
    },
    {
      name: 'restore an older version as a new one on top, with its own bytes',
      run: async ({ person }) => {
        const text = crypto.randomUUID();
        const { id } = await upload(person, 'Invoice.txt', text);
        await person.versions.add({ path: { id }, body: { file: textFile('Invoice.txt') } });

        const restored = await person.versions.restore({ path: { id, number: '1' } });
        const download = await person.documents.download({ path: { id } });

        expect(restored).toMatchObject({ versionNumber: 3, duplicateOf: [] });
        expect(download.fileName).toBe('Invoice.txt');
        expect(await textOf(download)).toBe(text);
        const [newest] = (await person.versions.list({ path: { id }, query: { limit: 1 } })).items;
        expect(newest).toMatchObject({ number: 3, restoredFrom: 1 });
      },
    },
    {
      name: 'refuse restoring the current version with 409 version_is_current, and a missing one with 404',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Invoice.txt');

        const current = await refusalOf(person.versions.restore({ path: { id, number: '1' } }));
        const missing = await Promise.all(
          ['2', '0', 'one'].map((number) =>
            refusalOf(person.versions.restore({ path: { id, number } })),
          ),
        );

        expectProblem(current, 409, 'version_is_current');
        for (const refused of missing) expectProblem(refused, 404, 'version_not_found');
      },
    },
    {
      name: 'name an older version of the same document as a duplicate of a new one',
      run: async ({ person }) => {
        const text = crypto.randomUUID();
        const { id } = await upload(person, 'Invoice.txt', text);
        await person.versions.add({ path: { id }, body: { file: textFile('Draft.txt') } });

        const again = await person.versions.add({
          path: { id },
          body: { file: textFile('Invoice.txt', text) },
        });

        expect(again.duplicateOf).toEqual([
          {
            documentId: id,
            title: 'Invoice',
            versionNumber: 1,
            isCurrentVersion: false,
            inTrash: false,
          },
        ]);
      },
    },
    {
      name: 'let a Viewer read the history and download, and refuse their new version with 403',
      run: async (organization) => {
        const { id } = await upload(organization.person, 'Invoice.txt', 'Hello');
        const viewer = await addPerson(organization, 'viewer');

        const listed = await viewer.ps.versions.list({ path: { id } });
        const download = await viewer.ps.versions.download({ path: { id, number: '1' } });
        const refused = await refusalOf(
          viewer.ps.versions.add({ path: { id }, body: { file: textFile('Mine.txt') } }),
        );

        expect(listed.items).toHaveLength(1);
        expect(await textOf(download)).toBe('Hello');
        expectProblem(refused, 403, 'not_allowed');
      },
    },
  ],
};

const trash: CheckGroup = {
  name: 'the trash',
  checks: [
    {
      name: 'hide a trashed document as missing, list it in the trash, and restore it just as it was',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Old invoice.txt');
        await person.documents.moveToTrash({ path: { id } });

        const gone = await refusalOf(person.documents.get({ path: { id } }));
        const [listed] = (await person.trash.list({ query: { limit: 1 } })).items;
        await person.trash.restoreDocument({ path: { id } });

        expectProblem(gone, 404, 'document_not_found');
        expect(listed).toMatchObject({
          id,
          title: 'Old invoice',
          leftToOwnerAndAdmins: false,
          limited: false,
          peopleWithAccess: null,
        });
        expect(
          Date.parse(listed?.deletedForGoodAt ?? '') - Date.parse(listed?.deletedAt ?? ''),
        ).toBe(30 * 24 * 60 * 60 * 1000);
        expect((await person.documents.get({ path: { id } })).id).toBe(id);
        expectProblem(
          await refusalOf(person.trash.restoreDocument({ path: { id } })),
          404,
          'document_not_found',
        );
      },
    },
    {
      name: 'name a trashed document as a duplicate, marked as in the trash',
      run: async ({ person }) => {
        const text = crypto.randomUUID();
        const { id } = await upload(person, 'Old invoice.txt', text);
        await person.documents.moveToTrash({ path: { id } });

        const again = await upload(person, 'Copy.txt', text);

        expect(again.duplicateOf).toMatchObject([{ documentId: id, inTrash: true }]);
      },
    },
    {
      name: 'delete a trashed document for good, after which it is missing everywhere',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Old invoice.txt');
        await person.documents.moveToTrash({ path: { id } });

        await person.trash.deleteDocumentForGood({ path: { id } });

        for (const call of [
          () => person.trash.restoreDocument({ path: { id } }),
          () => person.trash.deleteDocumentForGood({ path: { id } }),
          () => person.documents.get({ path: { id } }),
        ]) {
          expectProblem(await refusalOf(call()), 404, 'document_not_found');
        }
      },
    },
    {
      name: 'refuse a document not in the trash with 404 document_not_found',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Invoice.txt');

        expectProblem(
          await refusalOf(person.trash.restoreDocument({ path: { id } })),
          404,
          'document_not_found',
        );
      },
    },
    {
      name: 'let a Member restore but refuse their delete for good, and refuse a Viewer the trash',
      run: async (organization) => {
        const member = await addPerson(organization, 'member');
        const viewer = await addPerson(organization, 'viewer');
        const { id } = await upload(member.ps, 'Old invoice.txt');
        await member.ps.documents.moveToTrash({ path: { id } });

        const forGood = await refusalOf(member.ps.trash.deleteDocumentForGood({ path: { id } }));
        const viewed = await refusalOf(viewer.ps.trash.list());
        await member.ps.trash.restoreDocument({ path: { id } });

        expectProblem(forGood, 403, 'not_allowed');
        expectProblem(viewed, 403, 'not_allowed');
        expect((await member.ps.documents.get({ path: { id } })).id).toBe(id);
      },
    },
  ],
};

export const versionTrashChecks: readonly CheckGroup[] = [versions, trash];
