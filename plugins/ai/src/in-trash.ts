// Whether a document is in the trash, looked up page by page in the trash list (newest-trashed
// first, so a document just moved there is soon found): by AI's job and `suggest` call as AI, and
// by its "AI suggestions" section as the person looking, to tell a document moved to the trash
// from one hidden from plugins, which PaperStack answers alike.
import type { HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';

/** How many trash rows are asked for at a time while looking for a document there. */
const trashPage = 100;

/** Whether document `documentId` is in the trash, as `api` sees the trash. */
export async function inTrash(
  api: Pick<HandlerContext['api'], 'trash'>,
  documentId: string,
): Promise<boolean> {
  let cursor: string | undefined;
  do {
    const page = await api.trash.list({
      query: { limit: trashPage, ...(cursor === undefined ? {} : { cursor }) },
    });
    if (page.items.some(({ id }) => id === documentId)) return true;
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return false;
}
