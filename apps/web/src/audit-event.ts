import type { PillTone } from '@paperstack/ui/components/pill';
import {
  CircleCheck,
  CircleSlash,
  Clock3,
  type LucideIcon,
  OctagonX,
  RotateCw,
} from 'lucide-react';
import type { components } from '@/lib/api/schema.gen';

/**
 * The event an audit entry sent, from the single entry answer: `null` when its activity sends
 * none, `{ kept: false, name }` once it is no longer kept, otherwise the stored event with how its
 * delivery is going.
 */
export type EntryEvent = components['schemas']['AuditEntryEvent'];

/** A stored event the entry's answer still holds. */
export type KeptEvent = Extract<NonNullable<EntryEvent>, { kept: true }>;

/** One handler's line for a kept event. */
export type HandlerLine = KeptEvent['handlers'][number];

/** How the delivery of a kept event is going. */
export type EventStatus = KeptEvent['status'];

/** How many tries a handler gets on an event in all (the worker's limit). */
const triesInAll = 5;

/**
 * Each status as a pill (its word, colour and icon) beside one plain sentence (panel copy may say
 * "listener").
 */
export const statusShown: Record<
  EventStatus,
  { short: string; sentence: string; tone: PillTone; icon: LucideIcon }
> = {
  waiting: {
    short: 'Waiting',
    sentence: 'Waiting for the worker to deliver it.',
    tone: 'accent',
    icon: Clock3,
  },
  trying_again: {
    short: 'Trying again',
    sentence: 'A try failed; the worker will try again.',
    tone: 'warning',
    icon: RotateCw,
  },
  delivered: {
    short: 'Delivered',
    sentence: 'Delivered to everything that listens for it.',
    tone: 'success',
    icon: CircleCheck,
  },
  failed: {
    short: 'Failed',
    sentence: `At least one listener gave up, or failed all ${String(triesInAll)} of its tries.`,
    tone: 'danger',
    icon: OctagonX,
  },
  nobody_listens: {
    short: 'Saved',
    sentence: 'Saved. Nothing in PaperStack listens for this event yet.',
    tone: 'neutral',
    icon: CircleCheck,
  },
};

/** What "No longer kept" says about an event that was swept. */
export const noLongerKeptSentence =
  'Events are kept 30 days after they are delivered; this one has been cleaned up.';

/** The everyday label of each handler PaperStack ships, by its fixed name. */
const handlerLabels: Readonly<Record<string, string>> = {
  'search-text': 'Search text',
  thumbnail: 'Thumbnail',
};

/**
 * A handler's everyday label: a plugin's display name, the label of one PaperStack ships, else its
 * fixed name.
 */
export function handlerLabel({ name, displayName }: HandlerLine): string {
  return displayName ?? handlerLabels[name] ?? name;
}

/**
 * Each handler state as a few words from its line ("Done", "Try 2 of 5 failed", "Gave up",
 * "Removed from PaperStack"), with its text colour and icon.
 */
export const handlerStateShown: Record<
  HandlerLine['state'],
  { words: (line: HandlerLine) => string; text: string; icon: LucideIcon }
> = {
  waiting: { words: () => 'Not tried yet', text: 'text-accent', icon: Clock3 },
  trying_again: {
    words: ({ tries }) => `Try ${String(tries.length)} of ${String(triesInAll)} failed`,
    text: 'text-warning',
    icon: RotateCw,
  },
  done: { words: () => 'Done', text: 'text-success', icon: CircleCheck },
  failed: {
    words: ({ tries, gaveUp }) =>
      gaveUp ? 'Gave up' : `Failed after ${String(tries.length)} tries`,
    text: 'text-danger',
    icon: OctagonX,
  },
  // Closed when the worker started without this handler, or for a plugin, when it was turned off
  // or couldn't run: it will never have the event.
  dropped: {
    words: ({ displayName }) => (displayName === null ? 'Removed from PaperStack' : 'Dropped'),
    text: 'text-ink-3',
    icon: CircleSlash,
  },
};

/** Whether a handler's line explains itself try by try: only when it failed or is trying again. */
export function showsTries({ state }: HandlerLine): boolean {
  return state === 'failed' || state === 'trying_again';
}

/** The stored event alone (envelope and data, without how its delivery is going), as JSON. */
export function storedEventJson(event: KeptEvent): string {
  const { id, name, version, happenedAt, organizationId, doer, subject, auditEntryId, data } =
    event;
  const stored = {
    id,
    name,
    version,
    happenedAt,
    organizationId,
    doer,
    subject,
    auditEntryId,
    data,
  };
  return JSON.stringify(stored, null, 2);
}
