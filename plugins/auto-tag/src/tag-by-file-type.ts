// The work auto-tag does on each event: read the document as it is now, and add the tag its file
// type gets, creating the tag when missing. It only ever adds tags.
import { GiveUp, type HandlerContext, refusalOf } from '@octabyte-io/paperstack-plugin-sdk';

import { taggedDocuments } from './data/tagged-documents.js';
import { fileGroupOf, fileGroups, reasonOf } from './file-types.js';
import { type AutoTagSettings, tagNameOf } from './settings.js';

type Context = HandlerContext<AutoTagSettings>;
type Api = Context['api'];
type Tag = Awaited<ReturnType<Api['tags']['create']>>;

const isRefusal = (error: unknown, code: string) => refusalOf(error)?.code === code;

const sameName = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

/** The organization's tag named `name` ignoring case, if there is one. */
export async function lookUp(api: Api, name: string): Promise<Tag | undefined> {
  const page = await api.tags.list({ query: { name } });
  return page.items.find((tag) => sameName(tag.name, name));
}

/**
 * The tag named `wanted.name` ignoring case: the one there is, or a new one in `wanted.color`.
 * When another caller makes it first (`409 tag_name_taken`), it is looked up again.
 */
async function tagNamed(api: Api, wanted: Pick<Tag, 'name' | 'color'>): Promise<Tag> {
  const found = await lookUp(api, wanted.name);
  if (found) return found;
  try {
    return await api.tags.create({ body: { name: wanted.name, color: wanted.color } });
  } catch (error) {
    if (!isRefusal(error, 'tag_name_taken')) throw error;
    const made = await lookUp(api, wanted.name);
    if (!made) throw error;
    return made;
  }
}

/**
 * What tagging a document did: added the tag named `tagName`, found it there already, or found no
 * type that fits (`none`).
 */
export type Tagging = { readonly tagName: string; readonly added: boolean } | 'none';

/**
 * Adds the tag of `document`'s current file type, by the name the settings give it now, unless it
 * has it already or no type fits, and keeps a record of the tag it added, for this organization.
 */
async function addTypeTag(ctx: Context, documentId: string): Promise<Tagging> {
  const document = await ctx.api.documents.get({ path: { id: documentId } });
  const group = fileGroupOf(document.mimeType);
  if (group === undefined) return 'none';
  const { color } = fileGroups[group];
  const wanted = { name: tagNameOf(ctx.settings, group), color };
  const there = document.tags.find((tag) => sameName(tag.name, wanted.name));
  if (there) return { tagName: there.name, added: false };
  const tag = await tagNamed(ctx.api, wanted);
  // The record is written first and the tag added inside the same transaction, so a failed tag
  // keeps no record and a failed record adds no tag: the try that is made again finds the tag
  // still missing and does both, instead of finding the tag there and losing the record.
  await ctx.db.transaction(async (tx) => {
    await tx.insert(taggedDocuments).values({
      documentId: document.id,
      tagName: tag.name,
      reason: reasonOf(group),
      versionNumber: document.versionNumber,
    });
    try {
      await ctx.api.documents.addTag({ path: { id: document.id, tagId: tag.id } });
    } catch (error) {
      if (!isRefusal(error, 'too_many_tags')) throw error;
      throw new GiveUp(
        `Can’t add tag ${tag.id} to document ${document.id}: it already has the most tags a document may have`,
      );
    }
  });
  // Ids only, never the tag's or the file's name (ADR 0130).
  ctx.log.info(`Added tag ${tag.id} to document ${document.id}`);
  return { tagName: tag.name, added: true };
}

/**
 * Tags document `documentId` by its current file type, whether or not tagging new documents is
 * switched on, and answers what it did. A document that is gone or in the trash (`404`) ends
 * quietly (`undefined`); a missing scope or too many tags give up at once (`GiveUp`), as trying
 * again can't help. Anything else is thrown, so PaperStack tries again later.
 */
export async function tagDocument(ctx: Context, documentId: string): Promise<Tagging | undefined> {
  try {
    return await addTypeTag(ctx, documentId);
  } catch (error) {
    const refusal = refusalOf(error);
    if (refusal?.code === 'document_not_found') return undefined;
    if (refusal?.code === 'insufficient_scope') {
      throw new GiveUp(`Can’t tag the document by its file type: ${refusal.detail}`);
    }
    throw error;
  }
}

/**
 * Tags new document (or new version) `documentId` by its current file type, as
 * {@link tagDocument} does, unless tagging new documents is switched off in the settings: then it
 * does nothing at all.
 */
export async function tagByFileType(ctx: Context, documentId: string): Promise<void> {
  if (!ctx.settings.tagByFileType) return;
  await tagDocument(ctx, documentId);
}
