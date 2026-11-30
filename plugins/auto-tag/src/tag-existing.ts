// The "Tag existing documents" job, which the manifest's command of the same name starts: its
// listing step names every document the plugin can see, and its item step tags one of them by its
// file type, exactly as a new document is tagged. Each document is one job item, so a restart
// carries on where it stopped and one document that can't be tagged doesn't stop the rest.
import { GiveUp, ItemFailed, type PluginJobCode } from '@octabyte-io/paperstack-plugin-sdk';

import type { AutoTagSettings } from './settings.js';
import { tagDocument } from './tag-by-file-type.js';

/** The most documents a page of the list may hold, which makes the fewest calls. */
const pageSize = 100;

export const tagExisting: PluginJobCode<AutoTagSettings> = {
  async items(_input, ctx) {
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await ctx.api.documents.list({
        query: { limit: pageSize, ...(cursor === undefined ? {} : { cursor }) },
      });
      for (const document of page.items) ids.push(document.id);
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    return ids;
  },

  // A person asked for this run, so it tags even while tagging new documents is switched off. What
  // makes an event give up fails just this item, with the same reason.
  async run(documentId, _input, ctx) {
    try {
      await tagDocument(ctx, documentId);
    } catch (error) {
      if (error instanceof GiveUp) throw new ItemFailed(error.message);
      throw error;
    }
  },
};
