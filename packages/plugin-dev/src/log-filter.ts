// Which api and worker log lines `paperstack dev` shows, and how: the plugin's own lines marked
// with its name, every warning and error, and none of PaperStack's routine info lines.

/** What the filter is set for: the project's plugin, and whether `--verbose` asked for everything. */
export interface LogFilter {
  pluginName: string;
  verbose: boolean;
}

/** The colour codes PaperStack's logger writes even when nobody reads them in a terminal. */
const colours = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/** `docker compose logs` puts the container's name first: `worker-1  | <line>`. */
const containerPrefix = /^([a-z0-9][a-z0-9_.-]*?)(?:-\d+)?\s+\| ?(.*)$/;

/**
 * A line of PaperStack's logger: `[Nest] <pid>  - <time>   <LEVEL> [<context>] <message> +3ms`.
 * A plugin's `ctx.log` lines and anything it prints are written with the context `plugin:<name>`.
 */
const loggerLine =
  /^\[Nest\] \d+\s+-\s.*?\s(LOG|WARN|ERROR|FATAL|DEBUG|VERBOSE) (?:\[([^\]]*)\] )?(.*?)(?: \+\d+ms)?$/;

/** How the warning and error levels are shown, by the text logger's word and the JSON logger's. */
const shownLevels: Partial<Record<string, string>> = {
  WARN: 'warning',
  ERROR: 'error',
  FATAL: 'error',
  warn: 'warning',
  error: 'error',
  fatal: 'error',
};

/** The levels a JSON line of the built images' logger may carry (Nest's `log` is written `info`). */
const jsonLevels = new Set(['info', 'warn', 'error', 'fatal', 'debug', 'verbose']);

/** One entry of a logger line: its level, its context if any, and its message with any stack after it. */
interface Logged {
  level: string;
  context: string | undefined;
  message: string;
}

/**
 * A line of the built images' logger: one JSON object with `level`, `message`, `context` and, for an
 * error, its `stack`. Undefined for any other line, JSON or not.
 */
function jsonLine(text: string): Logged | undefined {
  if (!text.startsWith('{')) return undefined;
  let entry: unknown;
  try {
    entry = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof entry !== 'object' || entry === null) return undefined;
  const { level, context, message, stack } = entry as Record<string, unknown>;
  if (typeof level !== 'string' || !jsonLevels.has(level)) return undefined;
  const stackLines = (Array.isArray(stack) ? stack : [stack]).filter(
    (frame): frame is string => typeof frame === 'string',
  );
  return {
    level,
    context: typeof context === 'string' ? context : undefined,
    message: [typeof message === 'string' ? message : JSON.stringify(message), ...stackLines].join(
      '\n',
    ),
  };
}

/** A line of the text logger (`pnpm dev`), or undefined for any other line. */
function textLine(text: string): Logged | undefined {
  const logged = loggerLine.exec(text);
  if (logged === null) return undefined;
  const [, level = '', context, message = ''] = logged;
  return { level, context, message };
}

/**
 * How one line of `docker compose logs` for the api and the worker is shown, or undefined when it
 * is hidden. With `verbose` every line is shown as it came.
 */
export function shownLogLine(line: string, { pluginName, verbose }: LogFilter): string | undefined {
  if (verbose) return line;
  const plain = line.replace(colours, '');
  const prefixed = containerPrefix.exec(plain);
  const container = prefixed?.[1];
  const text = prefixed?.[2] ?? plain;
  if (text.trim() === '') return undefined;
  const logged = jsonLine(text) ?? textLine(text);
  // Not the logger's (a stack trace, a crash): always shown, as nothing says it's routine.
  if (logged === undefined) return container === undefined ? text : `${container}: ${text}`;
  const { level, context, message } = logged;
  const shownLevel = shownLevels[level];
  if (context === `plugin:${pluginName}`) {
    return `[${pluginName}] ${shownLevel === undefined ? '' : `${shownLevel}: `}${message}`;
  }
  if (shownLevel === undefined) return undefined;
  const from = container === undefined ? '' : `${container} `;
  return `${from}${shownLevel}: ${context === undefined ? '' : `[${context}] `}${message}`;
}
