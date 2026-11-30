// The work the plugin does when a document gets a tag: when it is the tag its settings name, the
// document moves into the folder its settings name, at the top, made when it is missing.
import { GiveUp, type HandlerContext, refusalOf } from '@octabyte-io/paperstack-plugin-sdk';

import { type PdfFolderSettings, trimmed } from './settings.js';

type Context = HandlerContext<PdfFolderSettings>;
type Api = Context['api'];
type Folder = Awaited<ReturnType<Api['folders']['create']>>;

/** Refusals of a move that trying again can't fix. */
const finalMoveRefusals = new Set([
  'people_would_lose_access',
  'more_people_would_see',
  'level_too_low',
  'not_allowed',
]);

const sameName = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

/** The folder at the top named `name` ignoring case, if there is one. */
async function lookUp(api: Api, name: string): Promise<Folder | undefined> {
  const { items } = await api.folders.list();
  return items.find((folder) => folder.parentId === null && sameName(folder.name, name));
}

/**
 * The folder at the top named `name`: the one there is, or a new one. When another caller makes
 * it first (`409 folder_name_taken`), it is looked up again.
 */
async function folderNamed(api: Api, name: string): Promise<Folder> {
  const found = await lookUp(api, name);
  if (found) return found;
  try {
    return await api.folders.create({ body: { name, parentId: null } });
  } catch (error) {
    if (refusalOf(error)?.code !== 'folder_name_taken') throw error;
    const made = await lookUp(api, name);
    if (!made) throw error;
    return made;
  }
}

/** Moves `documentId` into the set folder when `tagId` is the set tag and still on it. */
async function fileIfTagged(ctx: Context, documentId: string, tagId: string): Promise<void> {
  const document = await ctx.api.documents.get({ path: { id: documentId } });
  const tag = document.tags.find((each) => each.id === tagId);
  if (!tag || !sameName(tag.name, trimmed(ctx.settings.tagName))) return;
  const folder = await folderNamed(ctx.api, trimmed(ctx.settings.folderName));
  if (document.folder?.id === folder.id) return;
  try {
    await ctx.api.documents.update({ path: { id: document.id }, body: { folderId: folder.id } });
  } catch (error) {
    const refusal = refusalOf(error);
    if (!refusal || !finalMoveRefusals.has(refusal.code)) throw error;
    throw new GiveUp(
      `Can’t move document ${document.id} into folder ${folder.id}: ${refusal.detail}`,
    );
  }
  // By ids only: log lines never name files or folders (ids-only rule).
  ctx.log.info(`Moved document ${document.id} into folder ${folder.id}`);
}

/**
 * Files document `documentId`, which just got tag `tagId`, into the set folder when that is the set
 * tag. A document that is gone or in the trash (`404`) ends quietly; a missing scope or a move
 * PaperStack refuses for good gives up at once (`GiveUp`). Anything else is thrown, so PaperStack
 * tries again later.
 */
export async function fileIntoFolder(
  ctx: Context,
  documentId: string,
  tagId: string,
): Promise<void> {
  try {
    await fileIfTagged(ctx, documentId, tagId);
  } catch (error) {
    const refusal = refusalOf(error);
    if (refusal?.code === 'document_not_found') return;
    if (refusal?.code === 'insufficient_scope') {
      throw new GiveUp(`Can’t file the document into its folder: ${refusal.detail}`);
    }
    throw error;
  }
}
