// The tiny test-only plugin the runtime checks run, in the test environment and on the api's real
// plugin stack, as plain JavaScript, so both sides run the very same code. It logs each hook it
// runs ("Hook <hook>") and each try of an event it is handed ("Heard <event> <subject id>"), then
// works, fails or gives up as the document's file name asks, and makes one change of its own whose
// event it must never hear. A document named "Settings…" has it log the settings it was handed;
// one named "Job…" has it start its job, and one named "Start rules…" has it log how starts that
// break the rules are refused. Its job logs each try of each item ("Tried <run> <item> by
// <person>"), failing an item named "broken…" every time and one named "gone…" at once
// (`ItemFailed`); its one command starts the job on the items fine, broken and gone, and its one
// list action, "Tidy these", starts it on the selected documents. A document named "Text…" has it
// hand in plugin text for the document's first version, whose `version.text_saved` it must never
// hear; it hears (and logs) every other plugin's. A document named "Versions…" has it log its first
// version ("Version <document> <version> first"), and every `version.created` has it log the new
// version and the one it was restored from ("Version <document> <version> <from or none>"), and
// every `version.text_read` the version read, how reading ended and who by ("Text read <document>
// <version> <state> by <doer kind>"), and every `version.text_saved` the version the text was
// handed in for ("Text saved <document> <version>").

/** How the plugin's line for a `version.text_saved` starts: see {@link textSavedLine}. */
const textSavedStart = 'Text saved';

export const runtimePlugin = {
  manifest: {
    name: 'runtime-checker',
    version: '1.0.0',
    displayName: 'Runtime checker',
    paperstack: '*',
    scopes: ['tags:write', 'documents:write'],
    events: [
      'document.created',
      'tag.created',
      'version.created',
      'version.text_saved',
      'version.text_read',
    ],
    settings: [
      { key: 'greeting', type: 'text', label: 'Greeting', default: 'Hello' },
      { key: 'pages', type: 'number', label: 'Pages' },
      { key: 'loud', type: 'toggle', label: 'Loud' },
      {
        key: 'languages',
        type: 'multi_select',
        label: 'Languages',
        max: 2,
        default: ['eng'],
        options: [
          { value: 'eng', label: 'English' },
          { value: 'deu', label: 'German' },
          { value: 'fra', label: 'French' },
        ],
      },
      { key: 'apiKey', type: 'secret', label: 'API key' },
    ],
    jobs: [{ key: 'tidy', label: 'Tidy' }],
    commands: [
      {
        key: 'tidy-all',
        label: 'Tidy all',
        description: 'Tidies the three test items.',
        job: 'tidy',
        input: { items: ['fine', 'broken', 'gone'] },
      },
    ],
    ui: {
      listActions: [{ key: 'tidy-these', label: 'Tidy these', icon: 'tag', job: 'tidy' }],
    },
  },
  /** The plugin's `index.js`: one import of the SDK, then its default export. */
  code: `import { GiveUp, ItemFailed } from '@octabyte-io/paperstack-plugin-sdk';

const heard = (event, ctx) => ctx.log.info('Heard ' + event.name + ' ' + event.subject.id);

const hook = (name) => async (ctx) => ctx.log.info('Hook ' + name);

const outcome = (start) =>
  start.then(
    (runId) => 'started',
    (error) => error.message,
  );

const startRules = async (document, ctx) => {
  const line = (what) => ctx.log.info('Start ' + document.id + ' ' + what);
  line(await outcome(ctx.jobs.start('tidy', { items: [] }, { key: 'k'.repeat(201) })));
  line(await outcome(ctx.jobs.start('tidy', 'x'.repeat(64 * 1024))));
  line(await outcome(ctx.jobs.start('nope')));
  const key = 'same ' + document.id;
  const [first, second] = await Promise.all([
    ctx.jobs.start('tidy', { items: [] }, { key }),
    ctx.jobs.start('tidy', { items: [] }, { key }),
  ]);
  line(first === second ? 'same run' : 'two runs');
};

export default {
  onInstall: hook('onInstall'),
  onEnable: hook('onEnable'),
  onDisable: hook('onDisable'),
  events: {
    'document.created': async (event, ctx) => {
      heard(event, ctx);
      const document = await ctx.api.documents.get({ path: { id: event.subject.id } });
      if (document.fileName.startsWith('Fails')) {
        throw new Error('Can’t read ' + document.fileName);
      }
      if (document.fileName.startsWith('Gives up')) {
        throw new GiveUp('Won’t read ' + document.fileName);
      }
      if (document.fileName.startsWith('Job')) {
        const runId = await ctx.jobs.start('tidy', { items: ['fine ' + document.id] });
        ctx.log.info('Started ' + runId + ' for ' + document.id);
        return;
      }
      if (document.fileName.startsWith('Start rules')) {
        await startRules(document, ctx);
        return;
      }
      if (document.fileName.startsWith('Text')) {
        await ctx.api.versions.setPluginText({
          path: { id: document.id, number: '1' },
          body: { text: 'Words of ' + document.fileName },
        });
        return;
      }
      if (document.fileName.startsWith('Versions')) {
        ctx.log.info('Version ' + document.id + ' ' + event.data.versionId + ' first');
        return;
      }
      if (document.fileName.startsWith('Settings')) {
        const { apiKey } = ctx.settings;
        const length = apiKey === undefined ? 'none' : String(apiKey.length);
        ctx.log.info('Settings ' + document.id + ' ' + JSON.stringify(ctx.settings));
        ctx.log.info('Key ' + document.id + ' ' + apiKey + ' of length ' + length);
        return;
      }
      await ctx.api.tags.create({ body: { name: 'Seen ' + document.id } });
    },
    'tag.created': async (event, ctx) => {
      heard(event, ctx);
    },
    'version.created': async (event, ctx) => {
      heard(event, ctx);
      const from = event.data.restoredFromVersionId ?? 'none';
      ctx.log.info('Version ' + event.subject.id + ' ' + event.data.versionId + ' ' + from);
    },
    'version.text_saved': async (event, ctx) => {
      heard(event, ctx);
      ctx.log.info('${textSavedStart} ' + event.subject.id + ' ' + event.data.versionId);
    },
    'version.text_read': async (event, ctx) => {
      heard(event, ctx);
      const { versionId, state } = event.data;
      ctx.log.info(
        'Text read ' + event.subject.id + ' ' + versionId + ' ' + state + ' by ' + event.doer.kind,
      );
    },
  },
  jobs: {
    tidy: {
      items: async (input) => input.items,
      run: async (item, input, ctx) => {
        const by = ctx.run.startedBy === null ? 'the plugin' : ctx.run.startedBy.name;
        ctx.log.info('Tried ' + ctx.run.id + ' ' + item + ' by ' + by);
        ctx.log.info('Input ' + ctx.run.id + ' ' + JSON.stringify(input));
        if (item.startsWith('broken')) throw new Error('Can’t tidy ' + item);
        if (item.startsWith('gone')) throw new ItemFailed(item + ' is gone');
      },
    },
  },
};
`,
} as const;

/** What the runtime plugin logs as it hears version `versionId` of `documentId` was read. */
export const textReadLine = (documentId: string, versionId: string): string =>
  `Text read ${documentId} ${versionId} read by system`;

/** What the runtime plugin logs as it hears plugin text was saved for version `versionId` of `documentId`. */
export const textSavedLine = (documentId: string, versionId: string): string =>
  `${textSavedStart} ${documentId} ${versionId}`;

/** What the runtime plugin logs as it is handed an event: one line per try. */
export const heardLine = (event: string, subjectId: string): string =>
  `Heard ${event} ${subjectId}`;

/** What the runtime plugin logs as it runs hook `hook`. */
export const hookLine = (hook: 'onInstall' | 'onEnable' | 'onDisable'): string => `Hook ${hook}`;

/** What the runtime plugin logs as it tries item `item` of run `runId`, started by `by`. */
export const triedLine = (runId: string, item: string, by: string | null): string =>
  `Tried ${runId} ${item} by ${by ?? 'the plugin'}`;
