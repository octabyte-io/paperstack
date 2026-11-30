// The audit log the test environment keeps, kept simply on purpose: one entry for each event a
// change sends (with the activity the real api records for it), its doer and subject, the plugin
// whose screen a person's change came through, and no details, request marks or access token. An
// entry a change started sits under the one that started it, as the real log folds it.
import type { Doer, Moment, NewEvent, World } from './world.js';

/** One audit entry, as the test environment keeps it. */
export interface KeptEntry {
  readonly id: string;
  readonly happenedAt: Moment;
  readonly activity: string;
  readonly doer: {
    readonly kind: 'person' | 'plugin' | 'system';
    readonly userId: string | null;
    readonly name: string | null;
    readonly email: string | null;
    readonly pluginName: string | null;
    readonly pluginVersion: null;
  };
  readonly subject: { readonly kind: string; readonly id: string; readonly name: string };
  /** The plugin whose screen a person's change came through, by name; null otherwise. */
  readonly throughPlugin: string | null;
  readonly causedBy: string | null;
  startedCount: number;
  /** The name of the event it sent. */
  readonly eventName: string;
}

/** The activity of an access change of `kind` (document or folder), by what changed. */
function accessActivity(kind: 'document' | 'folder', change: unknown): string {
  if (kind === 'document' && (change === 'limited' || change === 'followed')) {
    return `document.access_${change}`;
  }
  return `${kind}.${String(change)}`;
}

/** The activity the real api records for the change sending `event`. */
function activityOf({ name, data }: NewEvent): string {
  switch (name) {
    case 'document.created':
      return 'document.uploaded';
    case 'document.updated':
      return 'document.edited';
    case 'document.tagged':
      return 'document.tag_added';
    case 'document.untagged':
      return 'document.tag_removed';
    case 'document.deleted':
      return 'document.deleted_for_good';
    case 'document.value_changed': {
      const { value } = (data.changes ?? {}) as { value?: { to?: unknown } };
      return value?.to === null ? 'document.field_cleared' : 'document.field_set';
    }
    case 'version.created':
      return data.restoredFromVersionId ? 'version.restored' : 'version.added';
    case 'document.access_changed':
      return accessActivity('document', data.change);
    case 'folder.access_changed':
      return accessActivity('folder', data.change);
    case 'folder.updated':
      return 'folder.renamed';
    case 'tag.updated':
    case 'field.updated':
    case 'option.updated':
      return name.replace('updated', 'edited');
    default:
      return name;
  }
}

/** How `doer` is named on an entry. */
function doerOf(doer: Doer): KeptEntry['doer'] {
  switch (doer.kind) {
    case 'person':
      return {
        kind: 'person',
        userId: doer.user.id,
        name: doer.user.name,
        email: doer.email,
        pluginName: null,
        pluginVersion: null,
      };
    case 'plugin':
      return {
        kind: 'plugin',
        userId: null,
        name: doer.user.name,
        email: null,
        pluginName: doer.name,
        pluginVersion: null,
      };
    case 'system':
      return {
        kind: 'system',
        userId: null,
        name: null,
        email: null,
        pluginName: null,
        pluginVersion: null,
      };
  }
}

/** The entry `doer`'s change sending `change` leaves, at `happenedAt`. */
export function entryOf(
  world: World,
  doer: Doer,
  change: NewEvent,
  { happenedAt, causedBy }: { happenedAt: Moment; causedBy: string | null },
): KeptEntry {
  return {
    id: crypto.randomUUID(),
    happenedAt,
    activity: activityOf(change),
    doer: doerOf(doer),
    subject: { ...change.subject, name: world.nameOf(change.subject) },
    throughPlugin: doer.kind === 'person' ? (doer.through?.name ?? null) : null,
    causedBy,
    startedCount: 0,
    eventName: change.name,
  };
}
