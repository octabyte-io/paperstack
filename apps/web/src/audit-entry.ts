import { activityText, activityTitle } from '@/audit-activities';
import { browserLabel } from '@/browser-label';
import type { components } from '@/lib/api/schema.gen';
import type { ViewerPlace } from '@/time-format';

/** One audit entry, with names as they were when it happened. */
export type AuditEntry = components['schemas']['AuditEntry'];
/** One page of the audit log, newest first. */
export type AuditEntryPage = components['schemas']['AuditEntryPage'];

/** Who an entry says did it. */
type Doer = AuditEntry['doer'];

/**
 * The doer as the Who column shows it: the name saved with the entry (a plugin's display name
 * then), System, or Not signed in.
 */
export function doerName(doer: Doer): string {
  if (doer.kind === 'system') return 'System';
  if (doer.kind === 'not_signed_in') return 'Not signed in';
  return doer.name ?? 'Someone';
}

/** An access token's hint (its last 4 characters) as PaperStack shows it: `pst_…a1b2`. */
export const tokenHint = (hint: string): string => `pst_…${hint}`;

/** An access token as its name and hint: "Backup script (pst_…a1b2)". */
export const tokenLabel = ({ name, hint }: { name: string; hint: string }): string =>
  `${name} (${tokenHint(hint)})`;

/**
 * What follows the doer of an entry made through an access token, "· via token 'Backup script'
 * (pst_…a1b2)", through a plugin's screen, "· through plugin 'word-count'" (its fixed name), or on
 * the server's command line, "· via the command line"; `null` for one made in a browser, by a
 * plugin or by PaperStack itself.
 */
export function viaText({
  accessToken,
  throughPlugin,
  fromCommandLine,
}: AuditEntry): string | null {
  if (accessToken !== null)
    return `· via token '${accessToken.name}' (${tokenHint(accessToken.hint)})`;
  if (throughPlugin !== null) return `· through plugin '${throughPlugin}'`;
  return fromCommandLine ? '· via the command line' : null;
}

/** The audit log's `doer` filter naming plugin `name` (its fixed name): `plugin:auto-tag`. */
export const pluginDoer = (name: string): string => `plugin:${name}`;

/** The plugin's fixed name a `doer` filter names, if it names one. */
export const pluginOfDoer = (doer: string): string | undefined =>
  /^plugin:./.test(doer) ? doer.slice('plugin:'.length) : undefined;

/**
 * What a plugin call's entry says was run: "Re-tag of Auto-tag by file type on Invoice.pdf", from
 * the call's words and the plugin's name saved with it; `undefined` when they are missing.
 */
function callRunText({ details, subject }: AuditEntry): string | undefined {
  const { label, pluginName } = details as { label?: unknown; pluginName?: unknown };
  if (typeof label !== 'string' || typeof pluginName !== 'string') return undefined;
  // A settings call runs on no document: its entry is about the plugin itself.
  const ran = `ran ${label} of ${pluginName}`;
  return subject.kind === 'document' ? `${ran} on ${subject.name}` : ran;
}

/**
 * What a plugin list action's entry says was run: "Re-tag of Auto-tag by file type on 20
 * documents", from the action's words, the plugin's name and the count saved with it; `undefined`
 * when they are missing.
 */
function listActionRunText({ details }: AuditEntry): string | undefined {
  const { label, pluginName, documents } = details as {
    label?: unknown;
    pluginName?: unknown;
    documents?: unknown;
  };
  if (typeof label !== 'string' || typeof pluginName !== 'string' || typeof documents !== 'number')
    return undefined;
  const count = `${documents.toLocaleString('en-US')} ${documents === 1 ? 'document' : 'documents'}`;
  return `ran ${label} of ${pluginName} on ${count}`;
}

/**
 * What a `version.text_read` entry says PaperStack did: "read the words in version 2", or
 * "couldn’t read the words in version 2" when it gave up; `undefined` when its details are missing.
 */
function textReadText({ details }: AuditEntry): string | undefined {
  const { version, state } = details as { version?: unknown; state?: unknown };
  if (typeof version !== 'number') return undefined;
  const words = `read the words in version ${String(version)}`;
  return state === 'failed' ? `couldn’t ${words}` : words;
}

/** What each plugin run's entry says was run, by its activity. */
const ranTexts: Partial<Record<AuditEntry['activity'], (entry: AuditEntry) => string | undefined>> =
  { 'plugin.call_run': callRunText, 'plugin.list_action_run': listActionRunText };

/** What an entry of these activities says happened, from its details, in a sentence and a title. */
const detailTexts: Partial<
  Record<AuditEntry['activity'], (entry: AuditEntry) => string | undefined>
> = { 'version.text_read': textReadText };

/**
 * The entry's activity as a title, from its details where they say more: "Couldn’t read the words
 * in version 2"; otherwise the activity's own title, "Edited a document’s details".
 */
export function entryTitle(entry: AuditEntry): string {
  const text = detailTexts[entry.activity]?.(entry);
  return text === undefined
    ? activityTitle(entry.activity)
    : text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Who did what, in one sentence: "Daniel Reyes edited a document’s details", "Auto-tag by file
 * type (plugin) added a tag to a document", "Omar Ali ran Re-tag of Auto-tag by file type on
 * Invoice.pdf", "Omar Ali ran Clear history of Auto-tag", "Sam Wu ran Re-tag of Auto-tag by file type
 * on 20 documents".
 */
export function entrySentence(entry: AuditEntry): string {
  const { doer, activity } = entry;
  const who =
    doer.kind === 'not_signed_in'
      ? 'Someone not signed in'
      : doer.kind === 'plugin'
        ? `${doerName(doer)} (plugin)`
        : doerName(doer);
  const what = (ranTexts[activity] ?? detailTexts[activity])?.(entry);
  return `${who} ${what ?? activityText(activity)}`;
}

/**
 * Where the entry came from: its IP and the browser on its system ("203.0.113.5 · Firefox on
 * Windows"), the IP alone without a user agent, or "—" when it came from no browser (System).
 */
export function fromText({ ip, userAgent, browser, os }: AuditEntry): string {
  const parts = [ip, userAgent === null ? null : browserLabel({ browser, os })];
  const known = parts.filter((part) => part !== null);
  return known.length === 0 ? '—' : known.join(' · ');
}

const subjectWords = {
  document: 'Document',
  folder: 'Folder',
  tag: 'Tag',
  field: 'Field',
  option: 'Option',
  invite: 'Invite',
  person: 'Person',
  organization: 'Organization',
  access_token: 'Access token',
  plugin: 'Plugin',
} as const satisfies Record<AuditEntry['subject']['kind'], string>;

/** The kind of thing an entry happened to, as a word: "Document", "Person". */
export function subjectWord(kind: AuditEntry['subject']['kind']): string {
  return subjectWords[kind];
}

/** When it happened, in full and to the second, in the viewer's locale and time zone. */
export function toTheSecond(at: string, { locale, timeZone }: ViewerPlace = {}): string {
  return new Intl.DateTimeFormat(locale, { timeZone, dateStyle: 'medium', timeStyle: 'medium' })
    .format(new Date(at))
    .replace(/\u202f/g, ' ');
}
