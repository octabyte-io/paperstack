// File PDFs into a folder, the example plugin that needs another: each document that gets the tag
// "PDF" moves into the folder "PDFs" at the top, made when it is missing (both names its settings
// can change). It tags nothing itself: its manifest `requires` Auto-tag by file type >=1.0.0, which
// does, and PaperStack runs it only while that Auto-tag runs in the same organization. The two work
// together only through PaperStack's API and events, never each other's code or data. Copy this
// folder as a template. PaperStack runs the built `dist/index.js` (package.json's `main`) and
// supplies its own copy of the SDK, so the SDK is only a dev and peer dependency.
import { definePlugin } from '@octabyte-io/paperstack-plugin-sdk';

import { fileIntoFolder } from './file-into-folder.js';
import type { PdfFolderSettings } from './settings.js';

export default definePlugin<PdfFolderSettings>({
  events: {
    'document.tagged': async (event, ctx) => {
      await fileIntoFolder(ctx, event.subject.id, event.data.tagId);
    },
  },
});
