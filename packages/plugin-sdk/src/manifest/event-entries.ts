// A manifest's `events` entries (see the ADR on each plugin naming the version it wants): each is
// an event name, such as `document.moved`, or a name with the version the plugin hears, such as
// `document.moved@2`. A bare name hears the version sent at 1.0, for good (on PaperStack 0.x, the
// newest version).
import { sentEvents } from './sent-events.gen.js';

/** What PaperStack sends of one event name. */
export interface SentEventVersions {
  /** Its versions still sent, oldest first. */
  readonly versions: readonly number[];
  /** The version a bare name in a manifest hears: the one sent at 1.0 (on 0.x, the newest). */
  readonly bare: number;
  /** By version, the newer version each replaced one is replaced by; none when left out. */
  readonly replacedBy?: Readonly<Record<number, number>>;
}

/** What PaperStack sends of each event name it sends. */
export type SentVersions = Readonly<Record<string, SentEventVersions>>;

/** What this SDK's PaperStack sends of each event name. */
export const sentVersions: SentVersions = sentEvents;

/** An entry naming a version: the name, `@`, and a whole number from 1. */
const versioned = /^(.+)@([1-9]\d*)$/u;

/**
 * Manifest `events` entry `entry` read: the event name, and the version it names (`undefined`
 * for a bare name).
 */
export function readEventEntry(entry: string): { name: string; version: number | undefined } {
  const match = versioned.exec(entry);
  return match?.[1] && match[2]
    ? { name: match[1], version: Number(match[2]) }
    : { name: entry, version: undefined };
}
