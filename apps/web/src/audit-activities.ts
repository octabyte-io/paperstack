import type { components } from '@/lib/api/schema.gen';

/** An activity's stored name, such as `document.trashed`. */
type AuditActivity = components['schemas']['AuditActivity'];

/** The areas activities are grouped in, in the order the page lists them. */
export type ActivityArea =
  | 'Documents'
  | 'Versions'
  | 'Folders'
  | 'Tags'
  | 'Fields'
  | 'People'
  | 'Organization'
  | 'Sign-in and passwords'
  | 'Access tokens'
  | 'Plugins';

/**
 * Every activity's shown text, after the doer's name ("Daniel Reyes edited a document’s details"),
 * by area. The one place an activity is put into words, so the rows, the details panel and the
 * Activity menu agree; a new activity in the api fails the type check until it is named here.
 */
const activityAreas = {
  Documents: {
    'document.uploaded': 'uploaded a document',
    'document.edited': 'edited a document’s details',
    'document.moved': 'moved a document',
    'document.tag_added': 'added a tag to a document',
    'document.tag_removed': 'took a tag off a document',
    'document.field_set': 'filled in a field on a document',
    'document.field_cleared': 'cleared a field on a document',
    'document.trashed': 'moved a document to the trash',
    'document.restored': 'restored a document from the trash',
    'document.deleted_for_good': 'deleted a document for good',
    'document.downloaded': 'downloaded a document',
    'document.tags_changed_in_bulk': 'changed tags on several documents',
    'document.access_limited': 'limited a document',
    'document.access_followed': 'made a document follow its folder again',
    'document.person_added': 'gave someone access to a document',
    'document.level_changed': 'changed someone’s level on a document',
    'document.person_removed': 'took someone’s access to a document away',
    'trash.emptied': 'emptied the trash',
    'trash.cleaned_up': 'cleaned up the trash',
    'export.started': 'started an export',
    'export.downloaded': 'downloaded an export',
    'export.cancelled': 'cancelled an export',
    'export.deleted': 'deleted an export',
  },
  Versions: {
    'version.added': 'added a new version',
    'version.restored': 'restored an older version',
    'version.downloaded': 'downloaded a version',
    'version.text_saved': 'handed in text found in a version',
    'version.text_read': 'read the words in a version',
    'version.thumbnail_retried': 'retried a version’s thumbnail',
    'version.text_reading_retried': 'retried reading a version’s words',
  },
  Folders: {
    'folder.created': 'made a folder',
    'folder.renamed': 'renamed a folder',
    'folder.moved': 'moved a folder',
    'folder.deleted': 'deleted a folder',
    'folder.limited': 'limited a folder',
    'folder.opened': 'stopped limiting a folder',
    'folder.person_added': 'gave someone access to a folder',
    'folder.person_removed': 'took someone’s access to a folder away',
    'folder.level_changed': 'changed someone’s level on a folder',
  },
  Tags: {
    'tag.created': 'made a tag',
    'tag.edited': 'edited a tag',
    'tag.deleted': 'deleted a tag',
  },
  Fields: {
    'field.created': 'made a field',
    'field.edited': 'edited a field',
    'field.deleted': 'deleted a field',
    'option.created': 'added an option',
    'option.edited': 'edited an option',
    'option.deleted': 'deleted an option',
  },
  People: {
    'invite.sent': 'sent an invite',
    'invite.resent': 'sent an invite again',
    'invite.link_made': 'made an invite link',
    'invite.cancelled': 'cancelled an invite',
    'invite.accepted': 'joined from an invite',
    'membership.role_changed': 'changed a role',
    'membership.deactivated': 'deactivated someone',
    'membership.reactivated': 'reactivated someone',
  },
  Organization: {
    'organization.set_up': 'set up the organization',
    'organization.edited': 'edited the organization',
    'organization.logo_changed': 'changed the logo',
    'organization.logo_removed': 'removed the logo',
    'organization.backup_made': 'made a backup of the server',
    'organization.restored_from_backup': 'restored the server from a backup',
    'organization.default_level_changed': 'changed the Default level',
    'event.delivery_retried': 'retried a failed event delivery',
    'queue.failed_retried': 'retried every failed item of a queue',
  },
  'Sign-in and passwords': {
    'user.signed_in': 'signed in',
    'user.sign_in_failed': 'failed to sign in',
    'user.signed_out': 'signed out',
    'user.other_sessions_signed_out': 'signed out other browsers',
    'user.password_changed': 'changed their password',
    'user.password_reset': 'reset their password',
    'user.reset_link_printed': 'printed a reset link',
  },
  'Access tokens': {
    'access_token.created': 'made an access token',
    'access_token.renamed': 'renamed an access token',
    'access_token.revoked': 'revoked an access token',
    'access_token.all_revoked': 'revoked all access tokens',
  },
  Plugins: {
    'plugin.installed': 'installed a plugin',
    'plugin.enabled': 'turned on a plugin',
    'plugin.disabled': 'turned off a plugin',
    'plugin.uninstalled': 'uninstalled a plugin',
    'plugin.data_deleted': 'deleted a plugin’s kept data',
    'plugin.scopes_approved': 'approved a plugin’s new scopes',
    'plugin.scopes_dropped': 'dropped the scopes a plugin no longer asks for',
    'plugin.version_changed': 'took in a new plugin version',
    'plugin.settings_changed': 'changed a plugin’s settings',
    'plugin.command_run': 'ran a plugin command',
    'plugin.call_run': 'ran a plugin call on a document',
    'plugin.list_action_run': 'ran a plugin list action on documents',
    'plugin.run_stopped': 'stopped a plugin job run',
    'plugin.failed_items_retried': 'tried a plugin job run’s failed items again',
  },
} as const satisfies Record<ActivityArea, Partial<Record<AuditActivity, string>>>;

/** Every activity named above. */
type Named = { [Area in ActivityArea]: keyof (typeof activityAreas)[Area] }[ActivityArea];

/** Accepts only `never`: an activity left unnamed above fails the type check where it is used. */
type NoneLeft<Unnamed extends never> = Unnamed;

/** Each activity's text and area, looked up by its stored name. */
const byName = Object.fromEntries(
  Object.entries(activityAreas).flatMap(([area, activities]) =>
    Object.entries(activities).map(([name, text]) => [name, { text, area }]),
  ),
) as Record<
  [NoneLeft<Exclude<AuditActivity, Named>>] extends [never] ? AuditActivity : never,
  { text: string; area: ActivityArea }
>;

/** The activity in words, after the doer's name: "moved a document to the trash". */
export function activityText(name: AuditActivity): string {
  return byName[name].text;
}

/** The activity in words for a heading, with a capital letter: "Moved a document to the trash". */
export function activityTitle(name: AuditActivity): string {
  const text = activityText(name);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Whether `text` is an activity's stored name, such as `folder.deleted`. */
export function isActivity(text: string): text is AuditActivity {
  return Object.hasOwn(byName, text);
}

/** One area of the Activity menu: its name and its activities, each by stored name and title. */
interface MenuArea {
  area: ActivityArea;
  activities: readonly { name: AuditActivity; text: string }[];
}

/** The Activity menu: every area in the page's order, each with its activities in words. */
export const activityMenu: readonly MenuArea[] = Object.entries(activityAreas).map(
  ([area, activities]) => ({
    area: area as ActivityArea,
    activities: Object.keys(activities).map((name) => ({
      name: name as AuditActivity,
      text: activityTitle(name as AuditActivity),
    })),
  }),
);

/** The area an activity belongs to, such as "Documents" or "People". */
export function activityArea(name: AuditActivity): ActivityArea {
  return byName[name].area;
}
