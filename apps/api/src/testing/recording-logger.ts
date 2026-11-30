import { ConsoleLogger } from '@nestjs/common';

type Level = 'debug' | 'log' | 'warn' | 'error';

/** One logged message. */
interface Entry {
  level: Level;
  message: string;
}

/** The context a Nest logger passes last, after the message and any other parameters. */
const contextOf = (rest: unknown[]): string | undefined => {
  const last = rest.at(-1);
  return typeof last === 'string' ? last : undefined;
};

/** Keeps what the api logs instead of printing it, so tests can check what reached the log. */
export class RecordingLogger extends ConsoleLogger {
  readonly entries: Entry[] = [];
  /** The logger's context (`Setup`, `Problem`, ...) of each entry, when it had one. */
  private readonly contexts = new Map<Entry, string>();

  /** Every message logged at one level, in order. */
  at(level: Level): string[] {
    return this.entries.filter((entry) => entry.level === level).map((entry) => entry.message);
  }

  /** Every message logged under `context` (say, a plugin's `plugin:hello`), in order, by level. */
  from(context: string): Entry[] {
    return this.entries.filter((entry) => this.contexts.get(entry) === context);
  }

  override debug(message: unknown, ...rest: unknown[]): void {
    this.keep({ level: 'debug', message: String(message) }, rest);
  }

  override log(message: unknown, ...rest: unknown[]): void {
    this.keep({ level: 'log', message: String(message) }, rest);
  }

  override warn(message: unknown, ...rest: unknown[]): void {
    this.keep({ level: 'warn', message: String(message) }, rest);
  }

  override error(message: unknown, ...rest: unknown[]): void {
    this.keep({ level: 'error', message: String(message) }, rest);
  }

  private keep(entry: Entry, rest: unknown[]): void {
    this.entries.push(entry);
    const context = contextOf(rest);
    if (context !== undefined) this.contexts.set(entry, context);
  }
}
