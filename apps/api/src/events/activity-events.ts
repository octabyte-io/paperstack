import type { Activity } from '../audit/activities.js';
import type { EventData, EventName } from './event-shapes.js';

/**
 * The event each activity's entry sends, or `null` for none (see the ADR on every activity saying
 * which event it sends). Keyed by every activity, so the api doesn't build while one is missing: a
 * new activity decides on purpose. It names no version; the recorder sends the newest.
 */
export const eventOfActivity = {
  'document.uploaded': 'document.created',
  'document.edited': 'document.updated',
  'document.moved': 'document.moved',
  'document.tag_added': 'document.tagged',
  'document.tag_removed': 'document.untagged',
  'document.field_set': 'document.value_changed',
  'document.field_cleared': 'document.value_changed',
  'document.trashed': 'document.trashed',
  'document.restored': 'document.restored',
  'document.deleted_for_good': 'document.deleted',
  'document.downloaded': null,
  'document.tags_changed_in_bulk': null,
  'document.access_limited': 'document.access_changed',
  'document.access_followed': 'document.access_changed',
  'document.person_added': 'document.access_changed',
  'document.level_changed': 'document.access_changed',
  'document.person_removed': 'document.access_changed',
  'trash.emptied': null,
  'trash.cleaned_up': null,
  'version.added': 'version.created',
  'version.restored': 'version.created',
  'version.downloaded': null,
  'version.text_saved': 'version.text_saved',
  'version.text_read': 'version.text_read',
  'version.thumbnail_retried': null,
  'version.text_reading_retried': null,
  'folder.created': 'folder.created',
  'folder.renamed': 'folder.updated',
  'folder.moved': 'folder.moved',
  'folder.deleted': 'folder.deleted',
  'folder.limited': 'folder.access_changed',
  'folder.opened': 'folder.access_changed',
  'folder.person_added': 'folder.access_changed',
  'folder.person_removed': 'folder.access_changed',
  'folder.level_changed': 'folder.access_changed',
  'tag.created': 'tag.created',
  'tag.edited': 'tag.updated',
  'tag.deleted': 'tag.deleted',
  'field.created': 'field.created',
  'field.edited': 'field.updated',
  'field.deleted': 'field.deleted',
  'option.created': 'option.created',
  'option.edited': 'option.updated',
  'option.deleted': 'option.deleted',
  'invite.sent': 'invite.created',
  'invite.resent': 'invite.renewed',
  'invite.link_made': 'invite.renewed',
  'invite.cancelled': 'invite.cancelled',
  'invite.accepted': 'membership.created',
  'membership.role_changed': 'membership.updated',
  'membership.deactivated': 'membership.deactivated',
  'membership.reactivated': 'membership.reactivated',
  'organization.set_up': 'organization.created',
  'organization.edited': 'organization.updated',
  'organization.default_level_changed': 'organization.updated',
  'organization.logo_changed': 'organization.updated',
  'organization.logo_removed': 'organization.updated',
  'organization.backup_made': null,
  'organization.restored_from_backup': null,
  'user.signed_in': null,
  'user.sign_in_failed': null,
  'user.signed_out': null,
  'user.other_sessions_signed_out': null,
  'user.password_changed': null,
  'user.password_reset': null,
  'user.reset_link_printed': null,
  'access_token.created': null,
  'access_token.renamed': null,
  'access_token.revoked': null,
  'access_token.all_revoked': null,
  'plugin.installed': 'plugin.installed',
  'plugin.enabled': 'plugin.enabled',
  'plugin.disabled': 'plugin.disabled',
  'plugin.uninstalled': 'plugin.uninstalled',
  'plugin.data_deleted': 'plugin.data_deleted',
  'plugin.scopes_approved': 'plugin.updated',
  'plugin.scopes_dropped': 'plugin.updated',
  'plugin.version_changed': 'plugin.updated',
  'plugin.settings_changed': null,
  'plugin.command_run': null,
  'plugin.call_run': null,
  'plugin.list_action_run': null,
  'plugin.run_stopped': null,
  'plugin.failed_items_retried': null,
  'export.started': null,
  'export.downloaded': null,
  'export.cancelled': null,
  'export.deleted': null,
  'event.delivery_retried': null,
  'queue.failed_retried': null,
} as const satisfies Record<Activity, EventName | null>;

type EventOfActivity = typeof eventOfActivity;

/** The data an entry of `activity` passes for its event: `never` when it sends none. */
export type ActivityEventData<A extends Activity> = EventOfActivity[A] extends EventName
  ? EventData<EventOfActivity[A]>
  : never;

/** The activities whose entries send no event. */
export type SilentActivity = {
  [A in Activity]: EventOfActivity[A] extends null ? A : never;
}[Activity];
