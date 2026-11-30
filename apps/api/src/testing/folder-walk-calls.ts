import { realPdf } from '@paperstack/config/test-files';
import { documentTrimmingMove, trimmingMove } from './access-walk-calls.js';
import { filePart, type startUploadHarness } from './upload-harness.js';
import type { Call, Params } from './walk-calls.js';

// The recording walk's calls of the folder endpoints: what each makes, straight in the database.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Puts a folder straight into the database (at the top unless `parentId`) and answers its id. */
async function addFolder(
  harness: Harness,
  name: string,
  parentId: string | null = null,
): Promise<string> {
  const [folder] = await harness.sql(
    `insert into folders (organization_id, name, created_by, parent_id) values ($1, $3, $2, $4)
     returning id::text`,
    [harness.owner.organizationId, harness.owner.userId, name, parentId],
  );
  return String(folder?.id);
}

/** Two folders at the top: the path's `:id` (Old) and another to move it into (Archive). */
const twoFolders = async (harness: Harness): Promise<Params> => ({
  id: await addFolder(harness, 'Old'),
  parentId: await addFolder(harness, 'Archive'),
});

/** "Finance" (the path's `:id`) holding "Invoices", which holds "2026" with an uploaded document. */
async function folderTreeWithDocument(harness: Harness): Promise<Params> {
  const id = await addFolder(harness, 'Finance');
  const invoices = await addFolder(harness, 'Invoices', id);
  const year = await addFolder(harness, '2026', invoices);
  const uploaded = await harness.upload([filePart('Invoice March.pdf', realPdf(1024))]);
  await harness.sql('update documents set folder_id = $1 where id = $2', [
    year,
    String(uploaded.body.id),
  ]);
  return { id, invoices, year };
}

/** The folder endpoints, as the recording walk calls them. */
export const folderWalk: Record<string, Call | Call[]> = {
  'POST /api/v1/folders': { body: { name: 'Old', parentId: null }, badBody: { name: '' } },
  'PATCH /api/v1/folders/:id': [
    {
      prepare: twoFolders,
      bodyOf: ({ parentId }) => ({ name: 'Older', parentId }),
      badBody: { name: '' },
    },
    trimmingMove,
    documentTrimmingMove,
  ],
  'DELETE /api/v1/folders/:id': { prepare: folderTreeWithDocument },
};
