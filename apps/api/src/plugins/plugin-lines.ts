import { Buffer } from 'node:buffer';
import { Logger } from '@nestjs/common';
import { pluginHandlerName } from '../events/event-handler.js';
import { runUnderRequestId } from '../logging/request-context.js';

/** The most bytes of one plugin line, about 8 KB: past it the line is cut (ADR 0130). */
export const mostPluginLineBytes = 8 * 1024;

/** What a cut line ends with. */
const cutMark = ' [cut]';

/**
 * The ids of the piece of work a plugin line was written in, where known: the request it runs
 * under (ADR 0130), and the event it was handed or the job run and item it works on.
 */
export interface PluginWork {
  requestId?: string | null;
  eventId?: string;
  runId?: string;
  item?: string;
}

/** The level of a plugin line, as `ctx.log` names it. */
type PluginLineLevel = 'info' | 'warn' | 'error';

/** What shows a plugin's secrets as `[secret]` in a text. */
interface Scrubber {
  scrub(text: string): string;
}

/** `text` cut to at most {@link mostPluginLineBytes} bytes of UTF-8, marked as cut when it was. */
function cut(text: string): string {
  if (Buffer.byteLength(text) <= mostPluginLineBytes) return text;
  const kept = Buffer.from(text).subarray(0, mostPluginLineBytes - Buffer.byteLength(cutMark));
  // A character cut in half decodes as U+FFFD at the end: drop it.
  return `${kept.toString().replace(/�+$/, '')}${cutMark}`;
}

/**
 * Writes one plugin's lines (its `ctx.log` lines, what it prints, the stack of each call that
 * failed) to the worker's log under `plugin:<name>` (ADR 0070): its secrets shown as `[secret]`,
 * cut at about 8 KB, tagged `plugin` with the ids of the work it was written in and under that
 * work's request id (ADR 0130), or none.
 */
export class PluginLines {
  private readonly logger: Logger;

  constructor(
    private readonly plugin: string,
    private readonly scrubber: Scrubber,
  ) {
    this.logger = new Logger(pluginHandlerName(plugin));
  }

  /** Writes `text` at `level`, written in `work` (none when not known). */
  write(level: PluginLineLevel, text: string, work: PluginWork = {}): void {
    const line = cut(this.scrubber.scrub(text));
    const { requestId, eventId, runId, item } = work;
    const fields = {
      plugin: this.plugin,
      ...(eventId !== undefined && { eventId }),
      ...(runId !== undefined && { runId }),
      ...(item !== undefined && { item }),
    };
    runUnderRequestId(requestId, () => {
      if (level === 'info') this.logger.log(line, fields);
      else this.logger[level](line, fields);
    });
  }
}
