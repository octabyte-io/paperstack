// Auto-tag's plugin calls. On a document, run when someone clicks its button or row-menu item, or
// opens its section, tab or the Facts card: "Re-tag" tags that one document by its file type now,
// "reason" says which tag it added for the file as it is now, and why, "history" lists every tag
// it added, and "facts" names them for the "Auto-tagged" fact line. On its settings page (see
// `settings-calls.ts`): "rules" previews what it does, and "clear-history" forgets its records.
import {
  type CallFacts,
  GiveUp,
  type HandlerContext,
  type PluginCalls,
} from '@octabyte-io/paperstack-plugin-sdk';
import { and, asc, desc, eq } from 'drizzle-orm';

import { taggedDocuments } from './data/tagged-documents.js';
import { fileGroupOf, reasonOf } from './file-types.js';
import type { AutoTagSettings } from './settings.js';
import { settingsCalls } from './settings-calls.js';
import { type Tagging, tagDocument } from './tag-by-file-type.js';

type Context = HandlerContext<AutoTagSettings>;

/** The most records the history tab lists: the latest ones. */
const mostHistory = 100;

/** The most characters a fact line's value may have, as PaperStack draws it. */
const mostFactLength = 200;

/** What Re-tag says it did, shown to the person as a toast. */
function messageOf(tagging: Tagging): string {
  if (tagging === 'none') return 'No file-type tag fits this file';
  return tagging.added ? `Tagged ${tagging.tagName}` : `Already tagged ${tagging.tagName}`;
}

/**
 * The tag auto-tag added for the document's file as it is now, and why: the newest record for its
 * current file type. Both are null when it hasn't tagged it for that type.
 */
async function reasonFor(
  ctx: Context,
  documentId: string,
): Promise<{ tag: string | null; reason: string | null }> {
  const document = await ctx.api.documents.get({ path: { id: documentId } });
  const group = fileGroupOf(document.mimeType);
  if (group === undefined) return { tag: null, reason: null };
  const [record] = await ctx.db
    .select({ tagName: taggedDocuments.tagName, reason: taggedDocuments.reason })
    .from(taggedDocuments)
    .where(
      and(eq(taggedDocuments.documentId, documentId), eq(taggedDocuments.reason, reasonOf(group))),
    )
    .orderBy(desc(taggedDocuments.taggedAt))
    .limit(1);
  return record ? { tag: record.tagName, reason: record.reason } : { tag: null, reason: null };
}

/**
 * The latest tags auto-tag added to the document, across its versions, newest first: each with
 * the version tagged (null on records kept before it was noted), the tag, why, and when.
 */
async function historyOf(ctx: Context, documentId: string) {
  const rows = await ctx.db
    .select({
      versionNumber: taggedDocuments.versionNumber,
      tagName: taggedDocuments.tagName,
      reason: taggedDocuments.reason,
      taggedAt: taggedDocuments.taggedAt,
    })
    .from(taggedDocuments)
    .where(eq(taggedDocuments.documentId, documentId))
    .orderBy(desc(taggedDocuments.taggedAt), desc(taggedDocuments.id))
    .limit(mostHistory);
  return { records: rows.map((row) => ({ ...row, taggedAt: row.taggedAt.toISOString() })) };
}

/**
 * The "Auto-tagged" fact line: the names of the tags auto-tag ever added to the document, oldest
 * first and once each (a tag later taken off by hand included), or null when it never tagged it.
 */
async function factsOf(ctx: Context, documentId: string) {
  const rows = await ctx.db
    .select({ tagName: taggedDocuments.tagName })
    .from(taggedDocuments)
    .where(eq(taggedDocuments.documentId, documentId))
    .orderBy(asc(taggedDocuments.taggedAt), asc(taggedDocuments.id));
  if (rows.length === 0) return { tagged: null };
  const names = [...new Set(rows.map((row) => row.tagName))].join(', ');
  return {
    tagged: names.length > mostFactLength ? `${names.slice(0, mostFactLength - 1)}…` : names,
  };
}

/**
 * The document a call runs on. Its document calls are document calls in the manifest, so
 * PaperStack always sends one; this only tells TypeScript so.
 */
function documentOf(call: CallFacts): string {
  if (call.where === 'settings') throw new GiveUp('This runs on a document.');
  return call.documentId;
}

export const calls: PluginCalls<AutoTagSettings> = {
  // A change call: tags this one document even when tagging new documents is switched off.
  retag: async (call, ctx) => {
    const tagging = await tagDocument(ctx, documentOf(call));
    if (tagging === undefined) throw new GiveUp('The document is gone or in the trash.');
    return { message: messageOf(tagging) };
  },
  reason: async (call, ctx) => reasonFor(ctx, documentOf(call)),
  history: async (call, ctx) => historyOf(ctx, documentOf(call)),
  facts: async (call, ctx) => factsOf(ctx, documentOf(call)),
  ...settingsCalls,
};
