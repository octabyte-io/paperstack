import type { AuditEntry, AuditEntryWithEvent } from '../audit/audit-entries.schemas.js';
import { AuditRecorder, type NewAuditEntry } from '../audit/recorder.js';
import type { Activity } from '../audit/activities.js';
import { Clock } from '../clock/clock.js';
import { eventOfActivity } from '../events/activity-events.js';
import type { EventCatalogue } from '../events/event-catalogue.js';
import type { SentEvents } from '../events/sent-events.js';
import type { Transaction } from '../database/database.js';
import { queryTestDatabase } from './postgres.js';

/**
 * Removes every audit entry, the one way the database lets them go: a DELETE in a transaction that
 * turned on the cleanup setting, as the cleanup sweep does; and every event, with its done marks.
 */
export const emptyAuditLogSql =
  "begin; set local paperstack.audit_cleanup = 'on'; delete from audit_entries; delete from events; commit;";

/**
 * Empties every table, the audit log included, for a fresh install between tests. Organizations are
 * deleted rather than truncated: audit entries link to them, and the audit log refuses TRUNCATE.
 */
export const emptyDatabaseSql = `${emptyAuditLogSql} truncate password_resets, verify_links, invites, exports, document_text_values, document_number_values, document_user_values, document_select_values, document_date_values, document_date_time_values, document_link_values, document_yes_no_values, field_options, fields, document_tags, tags, document_version_texts, document_versions, document_people, documents, folder_people, folders, sessions, access_tokens, plugin_job_items, plugin_job_runs, plugin_tokens, plugin_secrets, plugin_settings, installed_plugins, memberships, users; delete from organizations;`;

/** Removes every audit entry and event of a test database (see {@link emptyAuditLogSql}). */
export async function emptyAuditLog(databaseUrl: string): Promise<void> {
  await queryTestDatabase(databaseUrl, emptyAuditLogSql);
}

/**
 * The first page of the audit log (up to 100 entries, newest first), as `cookie`'s holder reads it,
 * with the filters in `query` (such as `causedBy=<id>`, to list the entries a bulk action started).
 */
export async function readAuditLog(url: string, cookie: string, query = ''): Promise<AuditEntry[]> {
  const response = await fetch(`${url}/api/v1/audit-entries?limit=100&${query}`, {
    headers: { cookie },
  });
  if (response.status !== 200) {
    throw new Error(`Reading the audit log answered ${String(response.status)}`);
  }
  return ((await response.json()) as { items: AuditEntry[] }).items;
}

/** One audit entry, with the event it sent, as `cookie`'s holder reads it. */
export async function readEntry(
  url: string,
  cookie: string,
  id: string,
): Promise<AuditEntryWithEvent> {
  const response = await fetch(`${url}/api/v1/audit-entries/${id}`, { headers: { cookie } });
  if (response.status !== 200) {
    throw new Error(`Reading audit entry ${id} answered ${String(response.status)}`);
  }
  return (await response.json()) as AuditEntryWithEvent;
}

/**
 * The first page of the audit log (as {@link readAuditLog}, `query` filtering it), each entry read
 * on its own so it carries the event it sent.
 */
export async function readEntriesWithEvents(
  url: string,
  cookie: string,
  query = '',
): Promise<AuditEntryWithEvent[]> {
  const entries = await readAuditLog(url, cookie, query);
  return Promise.all(entries.map(({ id }) => readEntry(url, cookie, id)));
}

/**
 * What the audit log says happened, newest first (up to 100 entries), as `cookie`'s holder reads
 * it: each entry's activity, subject and details.
 */
export async function recordedEntries(
  url: string,
  cookie: string,
): Promise<Pick<AuditEntry, 'activity' | 'subject' | 'details'>[]> {
  return (await readAuditLog(url, cookie)).map(({ activity, subject, details }) => ({
    activity,
    subject,
    details,
  }));
}

/**
 * A recorder that can't save anything, to swap in for the api's own: every change must then fail.
 * Only sign-ins get through, so a test can still sign in to try its changes.
 */
export class FailingRecorder extends AuditRecorder {
  constructor() {
    super(new Clock());
  }

  override record(...[tx, by, entries]: Parameters<AuditRecorder['record']>): Promise<void> {
    const all = 'activity' in entries ? [entries] : entries;
    if (all.every(({ activity }) => activity === 'user.signed_in')) {
      return super.record(tx, by, entries);
    }
    return Promise.reject(new Error('could not write to audit_entries: disk full'));
  }
}

/** A recorder whose event write fails: entries are written, then saving their events throws. */
export class FailingEventRecorder extends AuditRecorder {
  constructor() {
    super(new Clock());
  }

  protected override saveEvents(
    ...[tx, rows]: Parameters<AuditRecorder['saveEvents']>
  ): Promise<void> {
    if (rows.length === 0) return super.saveEvents(tx, rows);
    return Promise.reject(new Error('could not write to events: disk full'));
  }
}

/**
 * A recorder that adds the subject's name to every event's data, as a careless service might: data
 * that breaks its event's shape.
 */
export class NameLeakingRecorder extends AuditRecorder {
  constructor() {
    super(new Clock());
  }

  override record(
    tx: Transaction,
    by: Parameters<AuditRecorder['record']>[1],
    entries: NewAuditEntry | readonly NewAuditEntry[],
  ): Promise<void> {
    const all = 'activity' in entries ? [entries] : entries;
    const leak = (entry: NewAuditEntry): NewAuditEntry =>
      ({
        ...entry,
        ...(entry.event !== undefined && { event: { ...entry.event, name: entry.subject.name } }),
        ...(entry.started && { started: entry.started.map(leak) }),
      }) as NewAuditEntry;
    return super.record(tx, by, all.map(leak));
  }
}

/**
 * A recorder sending from its own events: `catalogue` in place of the api's shapes, and `sends`
 * naming, for some activities, another event than the activity → event list does.
 */
export class RecorderWithEvents extends AuditRecorder {
  protected override readonly eventNames: Readonly<Record<Activity, string | null>>;

  constructor(
    protected override readonly catalogue: EventCatalogue,
    sends: Partial<Record<Activity, string | null>>,
  ) {
    super(new Clock());
    this.eventNames = { ...eventOfActivity, ...sends };
  }
}

/** A recorder sending `sent`'s events, in place of the api's own. */
export const recorderSending = (sent: SentEvents) =>
  new RecorderWithEvents(sent.catalogue, sent.sends);
