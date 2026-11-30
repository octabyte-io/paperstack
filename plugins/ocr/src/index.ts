// OCR, the official plugin: each page of a new JPG, PNG or TIFF upload, and each scanned page of a
// new PDF, new versions and restores included, is read in the background with Tesseract, page by
// page, and the words found are kept in its plugin data and handed to PaperStack as the plugin's
// text for that version, so search finds and highlights the document by them. It keeps each
// version's OCR status in its own table too, which its "OCR" section in the document details shows
// through the `status` call. Its tables are
// made by the SQL in `migrations/`. It runs the system programs `tesseract`, libvips' and Poppler's
// (shipped beside it in the api image). PaperStack runs the built `dist/index.js` (package.json's
// `main`) and supplies its own copies of the SDK and of `drizzle-orm`.
import { definePlugin } from '@octabyte-io/paperstack-plugin-sdk';

import { forgetDocument } from './ocr-status.js';
import { readDocuments } from './read-documents.js';
import { forgetPages, readText, startReading, startReadingVersion } from './read-text.js';
import { calls } from './status-call.js';
import { clearLeftovers } from './try-folders.js';

// A plugin process starts by loading this code: clear the temp folders a crashed one left.
await clearLeftovers();

export default definePlugin({
  jobs: {
    // One run per version to read: a listing step, then one item per page.
    'read-text': readText,
    // Started by the "Read documents not read yet" and "Read again in the current languages"
    // commands, one item per document in their set, and by the "Read with OCR" list action, one
    // item per selected document; each document's item adds an item per page.
    'read-documents': readDocuments,
  },
  calls,
  events: {
    'document.created': startReading,
    // A new version, uploaded or restored, is read like a new document's first one.
    'version.created': startReadingVersion,
    // A document in the trash is not gone: only one deleted for good is forgotten.
    'document.deleted': async (event, ctx) => {
      await forgetDocument(ctx, event.subject.id);
      await forgetPages(ctx, event.subject.id);
    },
  },
});
