import type { RecordingLogger } from './recording-logger.js';
import { type TestPlugin, type TestPluginsFolder, testManifest } from './plugins-folder.js';

// The test-only plugin with plugin calls (never in the repo's plugins folder), "Greeter": each run
// of one of its calls is logged as JSON before it answers (an input over 4 KB as its size), so a test reads from the worker's log
// what reached the plugin's own process, and that nothing did when the api refused first. An
// input's `does` makes a call misbehave: `waits` (until its signal fires, which it logs, then
// throws), `ignores` (its signal, never ending), `throws`, `gives-up` (the SDK's `GiveUp`),
// `answers-big` (an answer over 64 KB) or `answers-date` (an answer that isn't plain JSON).

/** What Greeter logged for one run of one of its calls. */
export interface CallRun {
  call: string;
  facts: {
    where: 'document' | 'settings';
    /** Null for a settings call. */
    documentId: string | null;
    input: unknown;
    person: { id: string; name: string; role: string };
  };
  /** The context's keys, sorted. */
  keys: string[];
  signal: { isAbortSignal: boolean; aborted: boolean };
  /** The id of the plugin's process. */
  pid: number;
}

const ranPrefix = 'Ran call ';
const signalPrefix = 'Signal fired on ';

/**
 * Greeter's calls: `greet` reads, `stamp` changes (needing `documents.edit`), `inspect` needs
 * `audit.view`, `absent` reads but has no code, and `reset` is a settings change call, on no
 * document (ADR 0109).
 */
const greeterCalls = [
  { key: 'greet', label: 'Greet', kind: 'read' },
  { key: 'stamp', label: 'Stamp', kind: 'change' },
  { key: 'inspect', label: 'Inspect', kind: 'change', needs: 'audit.view' },
  { key: 'absent', label: 'Absent', kind: 'read' },
  { key: 'reset', label: 'Reset', kind: 'change', where: 'settings' },
];

/**
 * The code of a test plugin with calls `calls` (and jobs `jobs`, whose items do nothing, or the
 * source of its own `jobs` object, which may throw `ItemFailed`): each call logs its run (see
 * {@link callRunsOf}), then does what its input's `does` says, or answers as its own code in
 * `answering` (JavaScript source of an `async (facts, ctx) => answer` function) says, or answers its
 * greeting with what it was handed.
 */
export const recordingCallsCode = (
  calls: readonly string[],
  jobs: readonly string[] | string = [],
  answering: Readonly<Record<string, string>> = {},
) => `import { GiveUp, ItemFailed } from '@octabyte-io/paperstack-plugin-sdk';
const answering = { ${Object.entries(answering)
  .map(([call, code]) => `${JSON.stringify(call)}: ${code}`)
  .join(', ')} };
const ran = (call) => async (facts, ctx) => {
  // A plugin line is cut at about 8 KB: a big input is logged as its size.
  const size = JSON.stringify(facts.input ?? null).length;
  ctx.log.info(${JSON.stringify(ranPrefix)} + JSON.stringify({
    call,
    facts: size > 4096 ? { ...facts, input: { size } } : facts,
    keys: Object.keys(ctx).sort(),
    signal: { isAbortSignal: ctx.signal instanceof AbortSignal, aborted: ctx.signal.aborted },
    pid: process.pid,
  }));
  const does = facts.input?.does;
  if (does === 'waits') {
    await new Promise((resolve) => ctx.signal.addEventListener('abort', resolve));
    ctx.log.info(${JSON.stringify(signalPrefix)} + facts.documentId);
    throw new Error('Stopped at the signal');
  }
  if (does === 'ignores') await new Promise(() => undefined);
  if (does === 'throws') throw new Error('The greeting service is busy');
  if (does === 'gives-up') throw new GiveUp('This document has no text to greet yet');
  if (does === 'answers-big') return { text: 'x'.repeat(65 * 1024) };
  if (does === 'answers-date') return { when: new Date() };
  if (Object.hasOwn(answering, call)) return answering[call](facts, ctx);
  return { greeting: 'Hello, ' + facts.person.name, call, documentId: facts.documentId, input: facts.input };
};
export default {
  calls: { ${calls.map((call) => `${JSON.stringify(call)}: ran(${JSON.stringify(call)})`).join(', ')} },
  jobs: ${typeof jobs === 'string' ? jobs : `{ ${jobs.map((job) => `${JSON.stringify(job)}: { run: async () => undefined }`).join(', ')} }`},
};
`;

/** Greeter's code: its calls but `absent`, which has none. */
const greeterCode = recordingCallsCode(['greet', 'stamp', 'inspect', 'reset']);

/**
 * Adds Greeter to `folder` as plugin `name`, asking for `documents:read`; `fields` replaces or adds
 * manifest fields (say, a required setting, or a range no PaperStack fits), and `files` adds files
 * by their path in its folder (say, the UI file its `ui` block names).
 */
export async function addGreeter(
  folder: TestPluginsFolder,
  name = 'greeter',
  fields: Record<string, unknown> = {},
  files: TestPlugin['files'] = {},
): Promise<void> {
  await folder.add(name, {
    manifest: testManifest(name, { scopes: ['documents:read'], calls: greeterCalls, ...fields }),
    code: greeterCode,
    files,
  });
}

/** Every call run Greeter `name` logged in `logger`, oldest first. */
export function callRunsOf(logger: RecordingLogger, name = 'greeter'): CallRun[] {
  return logger
    .from(`plugin:${name}`)
    .filter(({ message }) => message.startsWith(ranPrefix))
    .map(({ message }) => JSON.parse(message.slice(ranPrefix.length)) as CallRun);
}

/** The ids of the documents on which a call of Greeter `name` logged in `logger` saw its signal fire. */
export function signalsFiredOf(logger: RecordingLogger, name = 'greeter'): string[] {
  return logger
    .from(`plugin:${name}`)
    .filter(({ message }) => message.startsWith(signalPrefix))
    .map(({ message }) => message.slice(signalPrefix.length));
}
