// Folders in `pnpm smoke` (scripts/smoke.ts), over HTTP through the web port: "Invoices" and "2026"
// inside it made, a real PDF uploaded into "2026" and listed there, moved to "Invoices", "2026"
// renamed, "Invoices" refused a place inside its own subfolder; after the api restart both folders
// are still there, and deleting "Invoices" trashes the document, which restores to the top.
import { realPdf } from '@paperstack/config/test-files';
import {
  expectEqual,
  get,
  listDocuments,
  patch,
  post,
  remove,
  step,
  uploadFile,
} from './smoke-http.ts';

interface Folder {
  id: string;
  parentId: string | null;
  name: string;
  documentCount: number;
}

/** What `pnpm smoke` made: the folders' ids and the document filed in them. */
export interface Filed {
  invoicesId: string;
  paidId: string;
  documentId: string;
}

/** Makes the folder `name` in `parentId` (the top for `null`) as the owner and answers its id. */
async function makeFolder(cookie: string, name: string, parentId: string | null): Promise<string> {
  let id = '';
  // Sent once: trying again would answer 409 (the name is taken).
  await step(
    `POST /api/v1/folders makes "${name}" and answers 201`,
    async () => {
      const made = await post('/api/v1/folders', { name, parentId }, cookie);
      expectEqual(made.status, 201, 'POST /api/v1/folders status');
      const folder = JSON.parse(made.body) as Folder;
      expectEqual({ name: folder.name, parentId: folder.parentId }, { name, parentId }, 'folder');
      id = folder.id;
    },
    0,
  );
  return id;
}

/** The ids of the documents directly in `folder` (`top` for those in no folder). */
const idsIn = async (cookie: string, folder: string) =>
  (await listDocuments(cookie, folder)).map(({ id }) => id);

/**
 * Before the api restart: makes "Invoices" and "2026" inside it, uploads a PDF into "2026" and
 * lists it there, moves it to "Invoices", renames "2026" to "Paid 2026", and checks "Invoices"
 * can't go inside it.
 */
export async function fileInFolders(cookie: string): Promise<Filed> {
  const invoicesId = await makeFolder(cookie, 'Invoices', null);
  const paidId = await makeFolder(cookie, '2026', invoicesId);
  let documentId = '';
  // Sent once: trying again would upload a second copy.
  await step(
    'POST /api/v1/documents?folder= uploads a PDF into "2026" and answers 201',
    async () => {
      const uploaded = await uploadFile(cookie, 'smoke-gas-bill.pdf', realPdf(4096), paidId);
      expectEqual(uploaded.status, 201, 'POST /api/v1/documents status');
      expectEqual(uploaded.document.folder, { id: paidId, name: '2026' }, 'document folder');
      documentId = uploaded.document.id;
    },
    0,
  );
  await step('GET /api/v1/documents?folder= lists the PDF in "2026"', async () => {
    expectEqual(await idsIn(cookie, paidId), [documentId], 'documents in "2026"');
  });
  await step('PATCH /api/v1/documents/{id} moves the PDF to "Invoices"', async () => {
    const moved = await patch(`/api/v1/documents/${documentId}`, { folderId: invoicesId }, cookie);
    expectEqual(moved.status, 200, 'PATCH /api/v1/documents/{id} status');
    const { folder } = JSON.parse(moved.body) as { folder?: unknown };
    expectEqual(folder, { id: invoicesId, name: 'Invoices' }, 'document folder');
    expectEqual(await idsIn(cookie, invoicesId), [documentId], 'documents in "Invoices"');
    expectEqual(await idsIn(cookie, paidId), [], 'documents in "2026"');
  });
  await step('PATCH /api/v1/folders/{id} renames "2026" to "Paid 2026"', async () => {
    const renamed = await patch(`/api/v1/folders/${paidId}`, { name: 'Paid 2026' }, cookie);
    expectEqual(renamed.status, 200, 'PATCH /api/v1/folders/{id} status');
    expectEqual((JSON.parse(renamed.body) as Folder).name, 'Paid 2026', 'folder name');
  });
  await step(
    'moving "Invoices" into "Paid 2026" is refused with 409 folder_inside_itself',
    async () => {
      const refused = await patch(`/api/v1/folders/${invoicesId}`, { parentId: paidId }, cookie);
      expectEqual(refused.status, 409, 'PATCH /api/v1/folders/{id} status');
      expectEqual(
        (JSON.parse(refused.body) as { code?: unknown }).code,
        'folder_inside_itself',
        'code',
      );
    },
  );
  return { invoicesId, paidId, documentId };
}

/** After the api restart: "Invoices" is still at the top holding the document, "Paid 2026" inside it. */
export async function foldersAreKept(cookie: string, filed: Filed): Promise<void> {
  await step(
    'the folders and the document filed in them are still there after the api restarts',
    async () => {
      const answer = await get('/api/v1/folders', cookie);
      expectEqual(answer.status, 200, 'GET /api/v1/folders status');
      const ours = (JSON.parse(answer.body) as { items: Folder[] }).items
        .filter(({ id }) => id === filed.invoicesId || id === filed.paidId)
        .map(({ id, parentId, name, documentCount }) => ({ id, parentId, name, documentCount }));
      expectEqual(
        ours,
        [
          { id: filed.invoicesId, parentId: null, name: 'Invoices', documentCount: 1 },
          { id: filed.paidId, parentId: filed.invoicesId, name: 'Paid 2026', documentCount: 0 },
        ],
        'folders',
      );
      expectEqual(
        await idsIn(cookie, filed.invoicesId),
        [filed.documentId],
        'documents in "Invoices"',
      );
    },
  );
}

/**
 * Deletes "Invoices": both folders go and the document moves to the trash; restoring it puts it at
 * the top, its folder being gone.
 */
export async function deleteInvoices(cookie: string, filed: Filed): Promise<void> {
  // Sent once: trying again would answer 404 (the folder is gone).
  await step(
    'DELETE /api/v1/folders/{id} deletes "Invoices" and trashes its document',
    async () => {
      const deleted = await remove(`/api/v1/folders/${filed.invoicesId}`, cookie);
      expectEqual(deleted.status, 204, 'DELETE /api/v1/folders/{id} status');
      const folders = (await get('/api/v1/folders', cookie)).body;
      expectEqual(
        [filed.invoicesId, filed.paidId].filter((id) => folders.includes(id)),
        [],
        'folders left',
      );
      const trash = (await get('/api/v1/trash', cookie)).body;
      expectEqual(trash.includes(filed.documentId), true, 'document in the trash');
    },
    0,
  );
  await step(
    'POST /api/v1/trash/{id}/restore puts the document back at the top',
    async () => {
      const restored = await post(`/api/v1/trash/${filed.documentId}/restore`, {}, cookie);
      expectEqual(restored.status, 204, 'POST /api/v1/trash/{id}/restore status');
      const top = await listDocuments(cookie, 'top');
      expectEqual(
        top.find(({ id }) => id === filed.documentId)?.folder,
        null,
        'restored document folder',
      );
    },
    0,
  );
}
