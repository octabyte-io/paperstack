// Auto-tag's settings calls, run by its "Auto-tag" section on its own page under Settings →
// Plugins, for the Owner and Admins: "rules" previews what it does with the saved settings, and
// "clear-history" forgets every record it kept for the organization. The tags stay.
import type { HandlerContext, PluginCalls } from '@octabyte-io/paperstack-plugin-sdk';
import { count } from 'drizzle-orm';

import { taggedDocuments } from './data/tagged-documents.js';
import { type FileGroup, fileGroups, reasonOf, type TagColor } from './file-types.js';
import { type AutoTagSettings, tagNameOf } from './settings.js';
import { lookUp } from './tag-by-file-type.js';

type Context = HandlerContext<AutoTagSettings>;

/** One group in the rule preview (a type, not an interface, so it counts as plain JSON). */
type GroupRule = {
  readonly group: FileGroup;
  readonly label: string;
  readonly fileTypes: string;
  /** The tag name its saved setting gives. */
  readonly tagName: string;
  /** That tag's color: the organization's tag's when there is one, else the one it would get. */
  readonly color: TagColor;
  /** How many tags of the group auto-tag added, as its records count them. */
  readonly added: number;
};

/** How many tags auto-tag added for each reason it records. */
async function addedByReason(ctx: Context): Promise<Map<string, number>> {
  const rows = await ctx.db
    .select({ reason: taggedDocuments.reason, added: count() })
    .from(taggedDocuments)
    .groupBy(taggedDocuments.reason);
  return new Map(rows.map(({ reason, added }) => [reason, added]));
}

/** The rule preview: whether new documents are tagged, then each group's rule. */
async function rulesOf(ctx: Context) {
  const added = await addedByReason(ctx);
  const groups: GroupRule[] = [];
  for (const group of Object.keys(fileGroups) as FileGroup[]) {
    const { label, color, fileTypes } = fileGroups[group];
    const tagName = tagNameOf(ctx.settings, group);
    const tag = await lookUp(ctx.api, tagName);
    groups.push({
      group,
      label,
      fileTypes,
      tagName,
      color: tag?.color ?? color,
      added: added.get(reasonOf(group)) ?? 0,
    });
  }
  return { tagByFileType: ctx.settings.tagByFileType, groups };
}

/** Forgets every record auto-tag kept for the organization; the tags it added stay. */
async function clearHistory(ctx: Context) {
  const cleared = await ctx.db.delete(taggedDocuments).returning({ id: taggedDocuments.id });
  const records = cleared.length === 1 ? 'record' : 'records';
  return { message: `Cleared ${String(cleared.length)} ${records}` };
}

export const settingsCalls: PluginCalls<AutoTagSettings> = {
  rules: async (_call, ctx) => rulesOf(ctx),
  'clear-history': async (_call, ctx) => clearHistory(ctx),
};
