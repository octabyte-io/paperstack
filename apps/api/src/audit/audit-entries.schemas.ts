import { z } from 'zod';
import { ListQuery } from '../api-pattern/list-page.js';
import { TimeZone } from '../api-pattern/time-zone.js';
import { type Activity, ActivityName, doerKinds, subjectKinds } from './activities.js';
import { EntryEvent } from '../events/entry-event.js';

/**
 * One audit entry, with names as they were when it happened. `doer.userId` and `email` are `null`
 * for a plugin, System and someone not signed in, and `doer.name` for the last two; a plugin's
 * `name` is its display name then, `pluginName` its fixed name and `pluginVersion` its version
 * then, both `null` for every other doer. A plugin's work has no `ip`, user agent or access token. `details` holds names, ids and before → after
 * values, shaped per activity. `causedBy` is the entry that started this one in bulk work, and
 * `startedCount` how many entries this one started. `ip` and the raw `userAgent` are the request's;
 * `browser` and `os` are names read from the user agent (no versions), `null` when they can't be
 * read. `accessToken` is the access token the work was done through (its `hint` the token's last 4
 * characters, shown as `pst_…a1b2`), with its name then; `null` for browser and System work.
 * `throughPlugin` is the fixed name of the plugin whose screen a person's work came through (the
 * doer is still the person, never the plugin), `null` for everything else.
 * `fromCommandLine` is `true` for work done on the server's command line (by the doer it names,
 * with no `ip` or user agent), `false` for everything else.
 */
export const AuditEntry = z
  .object({
    id: z.uuid(),
    happenedAt: z.iso.datetime(),
    activity: ActivityName,
    doer: z.object({
      kind: z.enum(doerKinds),
      userId: z.string().nullable(),
      name: z.string().nullable(),
      email: z.string().nullable(),
      pluginName: z.string().nullable(),
      pluginVersion: z.string().nullable(),
    }),
    subject: z.object({
      kind: z.enum(subjectKinds),
      id: z.string(),
      name: z.string(),
    }),
    details: z.record(z.string(), z.unknown()),
    causedBy: z.uuid().nullable(),
    startedCount: z.number().int().nonnegative(),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    browser: z.string().nullable(),
    os: z.string().nullable(),
    accessToken: z
      .object({ id: z.string(), name: z.string(), hint: z.string() })
      .nullable()
      .meta({ id: 'AuditEntryAccessToken' }),
    throughPlugin: z.string().nullable(),
    fromCommandLine: z.boolean(),
  })
  .meta({ id: 'AuditEntry' });

export type AuditEntry = z.infer<typeof AuditEntry>;

/** One audit entry as the single entry answer gives it: the entry, with the event it sent. */
export const AuditEntryWithEvent = AuditEntry.extend({ event: EntryEvent }).meta({
  id: 'AuditEntryWithEvent',
});

export type AuditEntryWithEvent = z.infer<typeof AuditEntryWithEvent>;

/** One page of the audit log, newest first; `nextCursor` is `null` on the last page. */
export const AuditEntryPage = z
  .object({
    items: z.array(AuditEntry),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: 'AuditEntryPage' });

export type AuditEntryPage = z.infer<typeof AuditEntryPage>;

/** The doers a filter names in words: whoever asks, System, or someone not signed in. */
const doerWords = ['me', 'system', 'not_signed_in'] as const;

/** An id, of a user, a subject or an entry, read in lower case as ids are stored. */
const EntryId = z.uuid().transform((id) => id.toLowerCase());

/** The start of a plugin doer filter, `plugin:<name>`. */
const pluginDoer = 'plugin:';

/**
 * One doer: a user's id, `me` (whoever asks), `system`, `not_signed_in` or `plugin:<name>`, a
 * plugin's fixed name, which isn't checked, so an uninstalled plugin's work is still found.
 */
const DoerFilter = z
  .string()
  .transform((sent) => sent.toLowerCase())
  .refine(
    (doer) =>
      (doerWords as readonly string[]).includes(doer) ||
      (doer.startsWith(pluginDoer) && doer.length > pluginDoer.length) ||
      EntryId.safeParse(doer).success,
    'Send a user id, me, system, not_signed_in or plugin:<name>.',
  )
  .meta({
    description:
      "A user id, `me` (whoever asks), `system`, `not_signed_in` or `plugin:<name>`, a plugin's fixed name; the name isn't checked, so an uninstalled plugin's work is still found.",
  });

/** The plugin a doer filter names, or `undefined` when it names no plugin. */
export function pluginOfDoer(doer: string): string | undefined {
  return doer.startsWith(pluginDoer) ? doer.slice(pluginDoer.length) : undefined;
}

const isActivity = (name: string): name is Activity =>
  (ActivityName.options as readonly string[]).includes(name);

/**
 * Activities, repeated as `?activity=<name>&activity=<name>`: an entry matches any of them. An
 * unknown name is refused on `activity` itself.
 */
const ActivityFilter = z
  .preprocess(
    (value) => (typeof value === 'string' ? [value] : value),
    z.array(z.string()).transform((names, context) =>
      names.filter((name): name is Activity => {
        if (isActivity(name)) return true;
        context.addIssue({ code: 'custom', message: `"${name}" is not an activity.` });
        return false;
      }),
    ),
  )
  .meta({
    type: 'array',
    items: { type: 'string', enum: [...ActivityName.options] },
    description: 'Stored activity names, repeated; an entry matches any of them.',
  });

/** A plain day, `YYYY-MM-DD`, judged in `tz`. */
const PlainDay = z.iso.date('Send a day as YYYY-MM-DD, such as 2026-10-31.');

/**
 * The audit log's paging, plus filters that must all match: `doer`, one doer, and `activity`, any
 * of several activities, `from` / `to`, the days it happened on (both kept), judged in `tz`, and `subject`, the id of what it
 * happened to (never checked, so something deleted for good is still found), and `accessToken`, the
 * id of the access token the work was done through (never checked either). `causedBy`, an entry's
 * id, lists the entries it started; without it, started entries fold under their starter when the
 * same filters list it. None is part of the
 * cursor: send the same ones with each page.
 */
export const AuditEntryListQuery = ListQuery.extend({
  doer: DoerFilter.optional(),
  activity: ActivityFilter.optional(),
  from: PlainDay.optional().meta({ description: 'The first day kept, judged in `tz`.' }),
  to: PlainDay.optional().meta({ description: 'The last day kept, judged in `tz`.' }),
  tz: TimeZone.default('UTC'),
  subject: EntryId.optional().meta({
    description:
      "The id of what the entries happened to (their main subject only), of any kind; it isn't checked, so something deleted for good is still found.",
  }),
  accessToken: EntryId.optional().meta({
    description:
      "An access token's id: lists the work done through it. It isn't checked, so the work of a token the sweep has deleted is still found.",
  }),
  causedBy: EntryId.optional().meta({
    description: 'An entry id: lists the entries it started, never folded.',
  }),
}).refine(({ from, to }) => from === undefined || to === undefined || from <= to, {
  path: ['from'],
  message: 'Must not be after `to`.',
});

export type AuditEntryListQuery = z.infer<typeof AuditEntryListQuery>;
