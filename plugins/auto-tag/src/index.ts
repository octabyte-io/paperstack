// Auto-tag by file type, the example plugin: each new document and each new version (a restore
// included) gets the tag of the file type it has now, such as "PDF" or "Image" (names its settings
// can change, or tagging switched off), and a record of
// each tag it added is kept in its own table (its plugin data) until the document is deleted for
// good. Its "Tag existing documents" command tags the documents already there the same way, its
// "Re-tag" call tags one document when someone asks, and its reason call says why a document has
// its tag. Copy this folder as a template. PaperStack runs the built `dist/index.js` (package.json's
// `main`), runs the SQL in `migrations/` (made by `pnpm db:generate`) before it, and supplies its
// own copies of the SDK and of `drizzle-orm`, so both are only dev and peer dependencies.
import { definePlugin } from '@octabyte-io/paperstack-plugin-sdk';
import { eq } from 'drizzle-orm';

import { calls } from './calls.js';
import { taggedDocuments } from './data/tagged-documents.js';
import type { AutoTagSettings } from './settings.js';
import { tagByFileType } from './tag-by-file-type.js';
import { tagExisting } from './tag-existing.js';

export default definePlugin<AutoTagSettings>({
  // Started by the "Tag existing documents" command, for the documents that were here before it.
  jobs: { 'tag-existing': tagExisting },
  // Its "Re-tag" button and the reason its section shows, on one document.
  calls,
  events: {
    'document.created': async (event, ctx) => {
      await tagByFileType(ctx, event.subject.id);
    },
    'version.created': async (event, ctx) => {
      await tagByFileType(ctx, event.subject.id);
    },
    // A document in the trash is not gone: only one deleted for good is forgotten.
    'document.deleted': async (event, ctx) => {
      await ctx.db.delete(taggedDocuments).where(eq(taggedDocuments.documentId, event.subject.id));
    },
  },
});
