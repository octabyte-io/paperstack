import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { AppName } from './apps.js';

/**
 * What a report may say about where an error happened (ADR 0127): the app, the release and the
 * environment, the request id, the route pattern with method and status of a request, the queue
 * name and job id of background work, and the plugin (name and version) whose work failed.
 * Nothing else reaches a report.
 */
export interface ReportFacts {
  app: AppName;
  release: string;
  environment: string;
  requestId?: string;
  request?: { method: string; route?: string; status: number };
  job?: { queue: string; jobId: string };
  plugin?: { name: string; version: string };
}

/** When the error happened, and the app's own folder, which the report's frames are relative to. */
export interface ReportPlace {
  at: Date;
  /** The app's folder, ending in `/` (`/app/` in the api image); frames inside it are shown from there. */
  root: string;
}

/** One stack frame: file, function and line only, never a variable's value. */
interface ReportFrame {
  filename: string;
  function: string;
  lineno: number;
}

/** One error of the chain: its type, its cleaned message and its frames. */
interface ReportException {
  type: string;
  value: string;
  stacktrace: { frames: ReportFrame[] };
}

/** A Sentry-format event holding the allowed fields only. */
export interface ErrorReport {
  event_id: string;
  timestamp: number;
  platform: 'node';
  level: 'error';
  release: string;
  environment: string;
  tags: Record<string, string>;
  exception: { values: ReportException[] };
}

const removed = '[removed]';

/** How many causes of an error a report follows, and how many frames and characters it keeps. */
const mostCauses = 3;
const mostFrames = 50;
const mostMessageLength = 300;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What a message may never show, each with what takes its place, in this order: links, email
 * addresses, values in parentheses after `=` (PostgreSQL's `Key (email)=(…)`), quoted values,
 * file paths, file names (anything shaped `name.ext`), IPv6 and IPv4 addresses, and this
 * server's hostname.
 */
const cleanings: readonly [RegExp, string][] = [
  [/\b[a-z][a-z\d+.-]*:\/\/\S+/gi, removed],
  [/[^\s@'"`()<>,;=]+@[^\s@'"`()<>,;]+/g, removed],
  [/=\([^)\n]*\)/g, `=(${removed})`],
  [/(?<!\w)"[^"\n]*"/g, `"${removed}"`],
  [/(?<!\w)'[^'\n]*'(?!\w)/g, `'${removed}'`],
  [/`[^`\n]*`/g, `\`${removed}\``],
  [/(?<![\w.\]])(?:[a-z]:)?(?:\.{0,2}[\\/][^\s'"`()<>,;[\]]+)+/gi, removed],
  [/(?<![\w.-])[\w-]+(?:\.[\w-]+)*\.[a-z][a-z\d]{0,4}(?![\w.-])/gi, removed],
  [/(?<![\w:])[\da-f]*(?::[\da-f]*){2,}(?![\w:])/gi, removed],
  [/(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w.])/g, removed],
  [new RegExp(`(?<![\\w.-])${escaped(hostname())}(?![\\w-])`, 'gi'), removed],
];

/**
 * The message's first line, cut short, with everything a message may never show replaced: what a
 * report or a log line may say of an error's message (ADR 0127, 0130).
 */
export function cleanMessage(message: string): string {
  const firstLine = (message.split('\n')[0] ?? '').slice(0, mostMessageLength);
  return cleanings.reduce((text, [pattern, by]) => text.replace(pattern, by), firstLine);
}

/** A V8 stack line: `at fn (file:line:column)` or `at file:line:column`. */
const stackLine = /^\s*at (?:async )?(?:(.+?) \()?(.+?):(\d+):\d+\)?$/;

/** Where a frame's file is, without the server's own folders: relative to the app's `root`, else from `node_modules/`. */
function frameFile(location: string, root: string): string {
  const path = location.startsWith('file://') ? fileURLToPath(location) : location;
  if (path.startsWith(root)) return path.slice(root.length);
  const modules = path.lastIndexOf('/node_modules/');
  if (modules !== -1) return path.slice(modules + 1);
  return path.startsWith('node:') ? path : (path.split(/[\\/]/).at(-1) ?? '');
}

/** The stack's frames, oldest call first, as Sentry lists them. */
function framesOf(stack: string | undefined, root: string): ReportFrame[] {
  const frames: ReportFrame[] = [];
  for (const line of (stack ?? '').split('\n')) {
    const match = stackLine.exec(line);
    if (!match?.[2] || !match[3]) continue;
    frames.push({
      filename: frameFile(match[2], root),
      function: match[1] ?? '<anonymous>',
      lineno: Number(match[3]),
    });
  }
  return frames.slice(0, mostFrames).reverse();
}

function exceptionOf(error: unknown, root: string): ReportException {
  if (!(error instanceof Error)) {
    const kind = error === null ? 'null' : typeof error;
    return { type: kind, value: `A ${kind} was thrown`, stacktrace: { frames: [] } };
  }
  return {
    type: error.name,
    value: cleanMessage(error.message),
    stacktrace: { frames: framesOf(error.stack, root) },
  };
}

/** The error and up to three of its causes, the deepest cause first as Sentry lists them. */
function chainOf(error: unknown, root: string): ReportException[] {
  const chain: ReportException[] = [];
  let current: unknown = error;
  for (let depth = 0; depth <= mostCauses && current !== undefined; depth++) {
    chain.unshift(exceptionOf(current, root));
    current = current instanceof Error ? current.cause : undefined;
  }
  return chain;
}

/** The tags: the app, then the request's or the job's facts and the plugin's, all as text. */
function tagsOf(facts: ReportFacts): Record<string, string> {
  return {
    app: facts.app,
    ...(facts.requestId !== undefined && { request_id: facts.requestId }),
    ...(facts.request && {
      method: facts.request.method,
      ...(facts.request.route !== undefined && { route: facts.request.route }),
      status: String(facts.request.status),
    }),
    ...(facts.job && { queue: facts.job.queue, job_id: facts.job.jobId }),
    ...(facts.plugin && { plugin: facts.plugin.name, plugin_version: facts.plugin.version }),
  };
}

/**
 * The Sentry-format event reporting `error` (ADR 0127) as it happened `at`, built from the allowed fields only: the
 * facts, and for the error and its causes the type, the cleaned message and the stack frames.
 * Nothing else the error carries (its other fields, a database error's detail, a query's
 * parameters on later lines) is ever read.
 */
export function errorReport(
  error: unknown,
  facts: ReportFacts,
  { at, root }: ReportPlace,
): ErrorReport {
  return {
    event_id: randomUUID().replaceAll('-', ''),
    timestamp: at.getTime() / 1000,
    platform: 'node',
    level: 'error',
    release: `paperstack@${facts.release}`,
    environment: facts.environment,
    tags: tagsOf(facts),
    exception: { values: chainOf(error, root) },
  };
}
