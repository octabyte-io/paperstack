import { inspect, styleText } from 'node:util';
import { type LogLevelName, logLevelNames } from '@paperstack/error-reports';

export type { LogLevelName };

/** The fixed fields web's lines carry, each only where it applies (ADR 0130). */
export interface LogFields {
  requestId?: string;
  method?: string;
  path?: string;
  status?: number;
  durationMs?: number;
}

/** Writes web's log lines, filtered by `LOG_LEVEL`. */
export type WebLog = (
  level: LogLevelName,
  context: string,
  message: string,
  fields: LogFields,
) => void;

/** How a {@link webLog} writes. */
interface WebLogOptions {
  level: LogLevelName;
  /** One JSON line per entry (the built image) rather than readable coloured text (`pnpm dev`). */
  json: boolean;
  /** Where each line goes; standard output (standard error for errors) unless given. */
  write?: (line: string) => void;
}

/** The colour of each level's words in readable text, as the api's (Nest's) text shows them. */
const colours = { error: 'red', warn: 'yellow', info: 'green', debug: 'magenta' } as const;

/** `text` in `colour`, always: `pnpm dev` asks for colours whatever the output is. */
const paint = (colour: Parameters<typeof styleText>[0], text: string) =>
  styleText(colour, text, { validateStream: false });

/** The readable text of one entry, shaped like the api's under `pnpm dev`. */
function asText(level: LogLevelName, context: string, message: string, fields: LogFields): string {
  const colour = colours[level];
  const time = new Date().toLocaleString();
  const levelWord = (level === 'info' ? 'LOG' : level.toUpperCase()).padStart(7);
  const shown = inspect(fields, { colors: true, compact: true, breakLength: Infinity });
  return [
    `${paint(colour, `[web] ${String(process.pid)}  - `)}${time}`,
    paint(colour, levelWord),
    paint('yellow', `[${context}]`),
    paint(colour, message),
    shown,
  ].join(' ');
}

/**
 * Web's logger: the same lines as the api's (`level`, `pid`, `timestamp`, `message`, `context`, the
 * fixed fields, `app: "web"`), as JSON or readable coloured text, dropping entries below `level`.
 */
export function webLog({ level, json, write }: WebLogOptions): WebLog {
  const most = logLevelNames.indexOf(level);
  return (lineLevel, context, message, fields) => {
    if (logLevelNames.indexOf(lineLevel) > most) return;
    const line = json
      ? JSON.stringify({
          level: lineLevel,
          pid: process.pid,
          timestamp: Date.now(),
          message,
          context,
          ...fields,
          app: 'web',
        })
      : asText(lineLevel, context, message, fields);
    if (write) write(line);
    else process[lineLevel === 'error' ? 'stderr' : 'stdout'].write(`${line}\n`);
  };
}
