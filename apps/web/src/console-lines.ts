import { format, stripVTControlCharacters } from 'node:util';
import { cleanMessage } from '@paperstack/error-reports';
import type { LogLevelName, WebLog } from './web-log';

/** The console's ways of printing, and the level each one's lines get. */
const levelOf = {
  error: 'error',
  warn: 'warn',
  log: 'info',
  info: 'info',
  debug: 'debug',
} as const satisfies Record<string, LogLevelName>;

/** A console whose printing {@link consoleAsLines} takes over. */
type PrintingConsole = Record<keyof typeof levelOf, (...values: unknown[]) => void>;

/** One printed value as a line may show it: an error by its type and cleaned message (ADR 0130). */
const shown = (value: unknown): unknown =>
  value instanceof Error ? `${value.name}: ${cleanMessage(value.message)}` : value;

/**
 * Makes what Next.js and web's own code print with `console` web lines (ADR 0130), context
 * `Console`, in the built image where lines are JSON. Errors and warnings are cleaned as an error
 * report's message is (their first line, with emails, paths and quoted values removed), since they
 * may carry what an error said about a document; other lines keep their words without colours.
 */
export function consoleAsLines(log: WebLog, printing: PrintingConsole = console): void {
  for (const [method, level] of Object.entries(levelOf) as [keyof typeof levelOf, LogLevelName][]) {
    printing[method] = (...values: unknown[]) => {
      const text = stripVTControlCharacters(format(...values.map(shown))).trim();
      const message = level === 'error' || level === 'warn' ? cleanMessage(text) : text;
      log(level, 'Console', message, {});
    };
  }
}
