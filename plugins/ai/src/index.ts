// AI, the official plugin: suggests a title and a description for each new document from its file
// name and text, with the AI provider the Owner chooses on its settings page (OpenAI, or another
// OpenAI-compatible server such as Ollama), and keeps each suggestion until a person accepts or
// rejects it. It needs the OCR plugin, whose words in scans and photos it sends too. Its tables are
// made by the SQL in `migrations/`. Once a new upload, a new version or a restore has its first
// real words, read by PaperStack or handed in by OCR, it asks the AI provider for a title and a
// description (see `suggest-job.ts`), which its "AI suggestions" section shows through the
// `suggestions` call; a person accepts or rejects each one there (see `decide-call.ts`), and asks
// for them on any document's current version with its `suggest` call, "Suggest with AI" (see
// `suggest-call.ts`), and on many at once with its "Suggest with AI" list action (see
// `suggest-listed-job.ts`); a field value changed with Edit is checked by its field's rule first
// (see `check-value-call.ts`). Its "Connection" box says whether AI is set up (see
// `connection-call.ts`) and tests the connection through the AI provider (see `test-connection-call.ts`). It forgets a
// document deleted for good, and ends the runs that turning it off stopped as it is turned on
// again (see `ai-runs.ts`). PaperStack runs the built `dist/index.js` (package.json's `main`) and
// supplies its own copies of the SDK and of `drizzle-orm`.
import { definePlugin } from '@octabyte-io/paperstack-plugin-sdk';

import { endStoppedRuns, forgetDocument } from './ai-runs.js';
import { checkValueCall } from './check-value-call.js';
import { connectionCall } from './connection-call.js';
import { decideCall } from './decide-call.js';
import { matchTagCall } from './match-tag-call.js';
import { suggestCall } from './suggest-call.js';
import { startOnTextRead, startOnTextSaved, suggestJob } from './suggest-job.js';
import { suggestListedJob } from './suggest-listed-job.js';
import { suggestionsCall } from './suggestions-call.js';
import { testConnectionCall } from './test-connection-call.js';
import { undoCall } from './undo-call.js';

export default definePlugin({
  // Turning AI off stopped its waiting jobs for good (ADR 0079): their runs end as stopped, and
  // nothing is caught up.
  onEnable: endStoppedRuns,
  jobs: { suggest: suggestJob, 'suggest-listed': suggestListedJob },
  calls: {
    suggestions: suggestionsCall,
    suggest: suggestCall,
    connection: connectionCall,
    'test-connection': testConnectionCall,
    decide: decideCall,
    'match-tag': matchTagCall,
    'check-value': checkValueCall,
    undo: undoCall,
  },
  events: {
    'version.text_read': startOnTextRead,
    'version.text_saved': startOnTextSaved,
    'document.deleted': (event, ctx) => forgetDocument(ctx, event.subject.id),
  },
});
