import type { RecordingLogger } from './recording-logger.js';
import type { TestPluginsFolder } from './plugins-folder.js';
import { testManifest } from './plugins-folder.js';

// Test-only plugins that hear events (never in the repo's plugins folder): each logs a line for
// every event it is handed, as JSON, so a test reads what reached the plugin's own process from
// the worker's log.

/** How a listening plugin answers each event it hears. */
export type ListenerAnswer = 'done' | 'throws' | 'gives_up';

/** What a listening plugin logged for one event: the event as handed, and its context. */
export interface Heard {
  event: {
    id: string;
    name: string;
    version: number;
    happenedAt: string;
    organizationId: string;
    doer: { kind: string; userId: string | null; pluginName: string | null };
    subject: { kind: string; id: string };
    auditEntryId: string | null;
    data: Record<string, unknown>;
  };
  ctx: {
    plugin: { name: string; version: string };
    organization: { id: string };
    keys: string[];
    signal: { isAbortSignal: boolean; aborted: boolean };
  };
}

const heardPrefix = 'Heard ';

/** The plain JavaScript of a plugin handling `events`, each answered with `answer`. */
function listenerCode(events: readonly string[], answer: ListenerAnswer): string {
  const outcome = {
    done: '',
    throws: "throw new Error('The tag service is busy');",
    gives_up: "throw new GiveUp('This plugin lacks the scope it needs');",
  }[answer];
  const handlers = events.map((name) => `    ${JSON.stringify(name)}: heard,`).join('\n');
  return `import { GiveUp } from '@octabyte-io/paperstack-plugin-sdk';
const heard = async (event, ctx) => {
  ctx.log.info(${JSON.stringify(heardPrefix)} + JSON.stringify({
    event,
    ctx: {
      plugin: ctx.plugin,
      organization: ctx.organization,
      keys: Object.keys(ctx).sort(),
      signal: { isAbortSignal: ctx.signal instanceof AbortSignal, aborted: ctx.signal.aborted },
    },
  }));
  ${outcome}
};
export default {
  events: {
${handlers}
  },
};
`;
}

/**
 * Adds the listening plugin `name` to `folder` (at `version`, 1.0.0 unless given): its manifest
 * asks for `scopes`, lists `events` (and `settings`, when given), and its code handles each event,
 * answering `answer`.
 */
export async function addListener(
  folder: TestPluginsFolder,
  name: string,
  {
    scopes = ['documents:read'],
    events = ['document.created', 'document.updated', 'document.moved'],
    answer = 'done',
    settings,
    version = '1.0.0',
  }: {
    scopes?: readonly string[];
    events?: readonly string[];
    answer?: ListenerAnswer;
    settings?: readonly Record<string, unknown>[];
    version?: string;
  } = {},
): Promise<void> {
  await folder.add(name, {
    manifest: testManifest(name, { version, scopes, events, ...(settings && { settings }) }),
    code: listenerCode(events, answer),
  });
}

/** Every event the listening plugin `name` logged hearing in `logger`, oldest first. */
export function heardBy(logger: RecordingLogger, name: string): Heard[] {
  return logger
    .from(`plugin:${name}`)
    .filter(({ message }) => message.startsWith(heardPrefix))
    .map(({ message }) => JSON.parse(message.slice(heardPrefix.length)) as Heard);
}
