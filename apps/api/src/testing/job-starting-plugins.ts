import type { RecordingLogger } from './recording-logger.js';
import { type TestPluginsFolder, testManifest } from './plugins-folder.js';

// The test-only plugin that starts its own jobs (never in the repo's plugins folder), "Starter":
// each `ctx.jobs.start` it makes, from its hooks, its event handler and its jobs, is logged as JSON
// with how it went, so a test reads from the worker's log what the plugin's own process saw.
//
// - `onInstall` and `onDisable` each try a start (refused, so the step still goes well);
// - `onEnable` starts `echo` with the input `{ from: 'onEnable' }`;
// - on each uploaded document it reads the document through `ctx.api`, then starts by its file
//   name: `keyed <key>.txt` starts `echo` with that dedupe key; `big…` with an input over 64 KB;
//   `odd…` with an input that isn't plain JSON (a date); `nest…` starts `nest`, whose item tries a
//   start of its own; `must…` starts `echo` and lets a refusal fail the handler; anything else
//   starts `echo` with the document's id as input;
// - `echo`'s item step logs what it got.

/** How one start went, as Starter logged it: where it was made, and the run's id or the error. */
export interface Start {
  where: string;
  outcome: { runId: string } | { error: string };
}

/** What Starter's `echo` job logged for one item. */
export interface Echo {
  input: unknown;
  run: string;
}

const startPrefix = 'Start ';
const echoPrefix = 'Echo ';

const starterCode = `const tryStart = async (ctx, where, job, input, options, rethrow = false) => {
  let outcome;
  try {
    outcome = { runId: await ctx.jobs.start(job, input, options) };
  } catch (error) {
    outcome = { error: error.message };
    if (rethrow) {
      ctx.log.info(${JSON.stringify(startPrefix)} + JSON.stringify({ where, outcome }));
      throw error;
    }
  }
  ctx.log.info(${JSON.stringify(startPrefix)} + JSON.stringify({ where, outcome }));
};
export default {
  onInstall: (ctx) => tryStart(ctx, 'onInstall', 'echo', { from: 'onInstall' }),
  onEnable: (ctx) => tryStart(ctx, 'onEnable', 'echo', { from: 'onEnable' }),
  onDisable: (ctx) => tryStart(ctx, 'onDisable', 'echo', { from: 'onDisable' }),
  events: {
    'document.created': async (event, ctx) => {
      const id = event.subject.id;
      const document = await ctx.api.request('GET /api/v1/documents/{id}', { path: { id } });
      const name = document.fileName;
      if (name.startsWith('keyed ')) {
        const key = name.slice('keyed '.length).replace(/\\.txt$/, '');
        await tryStart(ctx, name, 'echo', { documentId: id }, { key });
      } else if (name.startsWith('big')) {
        await tryStart(ctx, name, 'echo', { text: 'x'.repeat(70 * 1024) });
      } else if (name.startsWith('odd')) {
        await tryStart(ctx, name, 'echo', { when: new Date() });
      } else if (name.startsWith('nest')) {
        await tryStart(ctx, name, 'nest');
      } else if (name.startsWith('must')) {
        await tryStart(ctx, name, 'echo', { documentId: id }, undefined, true);
      } else {
        await tryStart(ctx, name, 'echo', { documentId: id });
      }
    },
  },
  jobs: {
    echo: {
      run: async (item, input, ctx) => {
        ctx.log.info(${JSON.stringify(echoPrefix)} + JSON.stringify({ input, run: ctx.run.id }));
      },
    },
    nest: {
      run: (item, input, ctx) => tryStart(ctx, 'nest', 'echo', { from: 'nest' }),
    },
  },
};
`;

/**
 * Adds Starter to `folder`: its manifest asks to read documents, hears `document.created`, lists
 * the jobs `echo` and `nest` and the command `echo-now` (starting `echo`).
 */
export async function addStarter(folder: TestPluginsFolder): Promise<void> {
  await folder.add('starter', {
    manifest: testManifest('starter', {
      scopes: ['documents:read'],
      events: ['document.created'],
      jobs: [
        { key: 'echo', label: 'Echo' },
        { key: 'nest', label: 'Nest' },
      ],
      commands: [{ key: 'echo-now', label: 'Echo now', description: 'Echoes once.', job: 'echo' }],
    }),
    code: starterCode,
  });
}

/** Every start Starter logged in `logger`, oldest first. */
export function startsIn(logger: RecordingLogger): Start[] {
  return logger
    .from('plugin:starter')
    .filter(({ message }) => message.startsWith(startPrefix))
    .map(({ message }) => JSON.parse(message.slice(startPrefix.length)) as Start);
}

/** Every item Starter's `echo` job worked, as logged in `logger`, oldest first. */
export function echoesIn(logger: RecordingLogger): Echo[] {
  return logger
    .from('plugin:starter')
    .filter(({ message }) => message.startsWith(echoPrefix))
    .map(({ message }) => JSON.parse(message.slice(echoPrefix.length)) as Echo);
}
