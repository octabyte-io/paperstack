import { z } from 'zod';

// The words of the audit log (see the ADRs on audit entries): every activity an entry can name, who
// can be its doer, and what kinds of thing it can happen to. One list, shared by the recorder, the
// endpoint labels, the list's filters and (through the OpenAPI document) the web.

/** Every activity, stored as `thing.what_happened`. */
const activities = [
  'document.uploaded',
  'document.edited',
  'document.moved',
  'document.tag_added',
  'document.tag_removed',
  'document.field_set',
  'document.field_cleared',
  'document.trashed',
  'document.restored',
  'document.deleted_for_good',
  'document.downloaded',
  'document.tags_changed_in_bulk',
  'document.access_limited',
  'document.access_followed',
  'document.person_added',
  'document.level_changed',
  'document.person_removed',
  'trash.emptied',
  'trash.cleaned_up',
  'version.added',
  'version.restored',
  'version.downloaded',
  'version.text_saved',
  'version.text_read',
  'version.thumbnail_retried',
  'version.text_reading_retried',
  'folder.created',
  'folder.renamed',
  'folder.moved',
  'folder.deleted',
  'folder.limited',
  'folder.opened',
  'folder.person_added',
  'folder.person_removed',
  'folder.level_changed',
  'tag.created',
  'tag.edited',
  'tag.deleted',
  'field.created',
  'field.edited',
  'field.deleted',
  'option.created',
  'option.edited',
  'option.deleted',
  'invite.sent',
  'invite.resent',
  'invite.link_made',
  'invite.cancelled',
  'invite.accepted',
  'membership.role_changed',
  'membership.deactivated',
  'membership.reactivated',
  'organization.set_up',
  'organization.edited',
  'organization.default_level_changed',
  'organization.logo_changed',
  'organization.logo_removed',
  'organization.backup_made',
  'organization.restored_from_backup',
  'user.signed_in',
  'user.sign_in_failed',
  'user.signed_out',
  'user.other_sessions_signed_out',
  'user.password_changed',
  'user.password_reset',
  'user.reset_link_printed',
  'access_token.created',
  'access_token.renamed',
  'access_token.revoked',
  'access_token.all_revoked',
  'plugin.installed',
  'plugin.enabled',
  'plugin.disabled',
  'plugin.uninstalled',
  'plugin.data_deleted',
  'plugin.scopes_approved',
  'plugin.scopes_dropped',
  'plugin.version_changed',
  'plugin.settings_changed',
  'plugin.command_run',
  'plugin.call_run',
  'plugin.list_action_run',
  'plugin.run_stopped',
  'plugin.failed_items_retried',
  'export.started',
  'export.downloaded',
  'export.cancelled',
  'export.deleted',
  'event.delivery_retried',
  'queue.failed_retried',
] as const;

export type Activity = (typeof activities)[number];

/** An activity's stored name; anything else is refused. */
export const ActivityName = z.enum(activities).meta({ id: 'AuditActivity' });

/**
 * Who did it: a user (kind `person`), a plugin through its plugin token (ADR 0076), System (such as
 * the trash clean-up), or someone not signed in.
 */
export const doerKinds = ['person', 'plugin', 'system', 'not_signed_in'] as const;

/**
 * What kind of thing an entry happened to. There is no version kind: a version's activities point
 * at its document, as do a tag added or removed.
 */
export const subjectKinds = [
  'document',
  'folder',
  'tag',
  'field',
  'option',
  'invite',
  'person',
  'organization',
  'access_token',
  'plugin',
] as const;

export type SubjectKind = (typeof subjectKinds)[number];
