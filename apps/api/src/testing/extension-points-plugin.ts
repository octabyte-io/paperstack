import { recordingCallsCode } from './call-plugins.js';
import { type TestPluginsFolder, testManifest } from './plugins-folder.js';
import type { RecordingLogger } from './recording-logger.js';

// The test-only "extension points check" plugin (never in the repo's plugins folder, and not
// official): it adds an entry at each of the five points of the documents list, the document panel
// and its own settings page (ADR 0107), each kind of call and `needs` among them. Each run of one of
// its calls is logged as Greeter's are (`callRunsOf(logger, extensionPointsCheck)`), so a test reads
// whether its code ran.

/** Its fixed name. */
export const extensionPointsCheck = 'extension-points-check';

/**
 * Its calls: `history`, `facts` and `notes` read for its tab and fact lines, `peek` reads, `mark`
 * changes (needing `documents.edit`) and `inspect` changes needing `audit.view` (its row-menu items);
 * `rules` is the settings read of its settings section, and `clear` a settings change (ADR 0109).
 */
const calls = [
  { key: 'history', label: 'History', kind: 'read' },
  { key: 'facts', label: 'Facts', kind: 'read' },
  { key: 'notes', label: 'Notes', kind: 'read' },
  { key: 'peek', label: 'Peek', kind: 'read' },
  { key: 'mark', label: 'Mark', kind: 'change' },
  { key: 'inspect', label: 'Inspect', kind: 'change', needs: 'audit.view' },
  { key: 'rules', label: 'Rules', kind: 'read', where: 'settings' },
  { key: 'clear', label: 'Clear history', kind: 'change', where: 'settings' },
];

/** Its jobs, which its list actions start. */
const jobs = [
  { key: 'mark-all', label: 'Mark them' },
  { key: 'count-all', label: 'Count them' },
];

/** Its command, starting `mark-all` on every document, as a plugin command does. */
const commands = [
  {
    key: 'mark-everything',
    label: 'Mark everything',
    description: 'Marks every document.',
    job: 'mark-all',
  },
];

const jobRanPrefix = 'Ran job ';
const listedPrefix = 'Listed ';

/**
 * Its jobs' code. Each item step logs what it was handed (see {@link jobRunsOf}). `mark-all`'s
 * listing step logs that it ran and lists every document (as a command's run needs); its item step
 * reads the document and fails one titled "Broken…" on purpose with `ItemFailed`, waits for its
 * signal on one titled "Slow…", else adds " (marked)" to its title as the plugin (with
 * `documents:write` approved). `count-all` only logs.
 */
const jobsCode = `{
  'mark-all': {
    items: async (input, ctx) => {
      ctx.log.info(${JSON.stringify(listedPrefix)} + JSON.stringify({ job: 'mark-all', run: ctx.run.id }));
      const page = await ctx.api.request('GET /api/v1/documents', { query: { limit: 100 } });
      return page.items.map((document) => document.id);
    },
    run: async (item, input, ctx) => {
      ctx.log.info(${JSON.stringify(jobRanPrefix)} + JSON.stringify({ job: 'mark-all', item, input, run: ctx.run }));
      const document = await ctx.api.request('GET /api/v1/documents/{id}', { path: { id: item } });
      if (document.title.startsWith('Broken')) throw new ItemFailed('This document is broken.');
      if (document.title.startsWith('Slow')) {
        await new Promise((resolve) => ctx.signal.addEventListener('abort', resolve));
        return;
      }
      await ctx.api.request('PATCH /api/v1/documents/{id}', {
        path: { id: item },
        body: { title: document.title + ' (marked)' },
      });
    },
  },
  'count-all': {
    run: async (item, input, ctx) => {
      ctx.log.info(${JSON.stringify(jobRanPrefix)} + JSON.stringify({ job: 'count-all', item, input, run: ctx.run }));
    },
  },
}`;

/** What the extension points check logged for one call of a job's item step. */
export interface JobItemRun {
  job: string;
  item: string;
  input: unknown;
  run: { id: string; job: string; startedBy: { id: string; name: string } | null };
}

/** Every call of a job's item step the extension points check `name` logged in `logger`. */
export function jobRunsOf(logger: RecordingLogger, name = extensionPointsCheck): JobItemRun[] {
  return logger
    .from(`plugin:${name}`)
    .filter(({ message }) => message.startsWith(jobRanPrefix))
    .map(({ message }) => JSON.parse(message.slice(jobRanPrefix.length)) as JobItemRun);
}

/** The run id of each call of a listing step the extension points check `name` logged. */
export function listingRunsOf(logger: RecordingLogger, name = extensionPointsCheck): string[] {
  return logger
    .from(`plugin:${name}`)
    .filter(({ message }) => message.startsWith(listedPrefix))
    .map(({ message }) => (JSON.parse(message.slice(listedPrefix.length)) as { run: string }).run);
}

/**
 * How its fact calls answer, by the document's title: `facts` misbehaves on purpose for the fact
 * lines `checked` and `marked` (a "Long…" document gets `checked` over 200 characters, "Shaped…"
 * a `marked` that isn't text, "Unsaid…" a `checked` of null, "Listed…" a list in place of an
 * object, "Slow…" no answer until its time limit, "Broken…" a throw), and `notes` always answers
 * `noted`.
 */
const factAnswers = {
  facts: `async (facts, ctx) => {
    const { title } = await ctx.api.documents.get({ path: { id: facts.documentId } });
    if (title.startsWith('Slow')) {
      await new Promise((resolve) => ctx.signal.addEventListener('abort', resolve));
      throw new Error('Too slow');
    }
    if (title.startsWith('Broken')) throw new Error('The facts service is down');
    if (title.startsWith('Long')) return { checked: 'x'.repeat(201), marked: 'No' };
    if (title.startsWith('Shaped')) return { checked: 'Yes', marked: { text: 'No' } };
    if (title.startsWith('Unsaid')) return { checked: null, marked: 'No' };
    if (title.startsWith('Listed')) return ['Yes', 'No'];
    return { checked: 'Checked ' + title, marked: 'No' };
  }`,
  notes: `async () => ({ noted: 'Noted' })`,
};

/**
 * Its `ui` block: a tab, three fact lines (two on one call), a list action needing the default
 * `documents.edit` and one needing `documents.download` (with a question), three row-menu items (a
 * read, a change with a question, and a change only the Owner and Admins may run), and a settings
 * section.
 */
const extensionPointsUI = {
  file: 'dist/ui.js',
  tabs: [{ key: 'history', title: 'Check history', call: 'history' }],
  facts: [
    { key: 'checked', label: 'Checked', call: 'facts' },
    { key: 'marked', label: 'Marked', call: 'facts' },
    { key: 'noted', label: 'Noted', call: 'notes' },
  ],
  listActions: [
    { key: 'mark-many', label: 'Mark', icon: 'stamp', job: 'mark-all' },
    {
      key: 'count-many',
      label: 'Count',
      icon: 'list-checks',
      job: 'count-all',
      needs: 'documents.download',
      confirm: 'Count them?',
    },
  ],
  rowMenu: [
    { key: 'peek-row', label: 'Peek', icon: 'eye', call: 'peek' },
    { key: 'mark-row', label: 'Mark', icon: 'stamp', call: 'mark', confirm: 'Mark it?' },
    { key: 'inspect-row', label: 'Inspect', icon: 'search', call: 'inspect' },
  ],
  settingsSections: [{ key: 'rules', title: 'Extension points check', call: 'rules' }],
};

/**
 * Adds the extension points check to `folder` as `name` (by default its own name), asking for
 * `documents:read`; `fields` replaces or adds manifest fields.
 */
export async function addExtensionPointsCheck(
  folder: TestPluginsFolder,
  name = extensionPointsCheck,
  fields: Record<string, unknown> = {},
): Promise<void> {
  await folder.add(name, {
    manifest: testManifest(name, {
      displayName: 'Extension points check',
      scopes: ['documents:read'],
      calls,
      jobs,
      commands,
      ui: extensionPointsUI,
      ...fields,
    }),
    code: recordingCallsCode(
      calls.map(({ key }) => key),
      jobsCode,
      factAnswers,
    ),
    files: { 'dist/ui.js': 'export default {};\n' },
  });
}
