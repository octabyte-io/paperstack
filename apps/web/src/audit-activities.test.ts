import { describe, expect, it } from 'vitest';
import {
  activityArea,
  activityMenu,
  activityText,
  activityTitle,
  isActivity,
} from './audit-activities';

describe('activity names', () => {
  it.each([
    ['document.edited', 'edited a document’s details', 'Documents'],
    ['document.trashed', 'moved a document to the trash', 'Documents'],
    ['document.tags_changed_in_bulk', 'changed tags on several documents', 'Documents'],
    ['document.access_limited', 'limited a document', 'Documents'],
    ['document.access_followed', 'made a document follow its folder again', 'Documents'],
    ['document.person_added', 'gave someone access to a document', 'Documents'],
    ['document.level_changed', 'changed someone’s level on a document', 'Documents'],
    ['document.person_removed', 'took someone’s access to a document away', 'Documents'],
    ['trash.emptied', 'emptied the trash', 'Documents'],
    ['trash.cleaned_up', 'cleaned up the trash', 'Documents'],
    ['export.started', 'started an export', 'Documents'],
    ['export.downloaded', 'downloaded an export', 'Documents'],
    ['export.cancelled', 'cancelled an export', 'Documents'],
    ['export.deleted', 'deleted an export', 'Documents'],
    ['version.restored', 'restored an older version', 'Versions'],
    ['folder.deleted', 'deleted a folder', 'Folders'],
    ['folder.limited', 'limited a folder', 'Folders'],
    ['folder.opened', 'stopped limiting a folder', 'Folders'],
    ['folder.person_added', 'gave someone access to a folder', 'Folders'],
    ['folder.person_removed', 'took someone’s access to a folder away', 'Folders'],
    ['folder.level_changed', 'changed someone’s level on a folder', 'Folders'],
    ['tag.edited', 'edited a tag', 'Tags'],
    ['option.created', 'added an option', 'Fields'],
    ['membership.role_changed', 'changed a role', 'People'],
    ['invite.accepted', 'joined from an invite', 'People'],
    ['organization.logo_removed', 'removed the logo', 'Organization'],
    ['organization.default_level_changed', 'changed the Default level', 'Organization'],
    ['organization.backup_made', 'made a backup of the server', 'Organization'],
    ['organization.restored_from_backup', 'restored the server from a backup', 'Organization'],
    ['user.sign_in_failed', 'failed to sign in', 'Sign-in and passwords'],
    ['user.reset_link_printed', 'printed a reset link', 'Sign-in and passwords'],
    ['access_token.created', 'made an access token', 'Access tokens'],
    ['access_token.renamed', 'renamed an access token', 'Access tokens'],
    ['access_token.revoked', 'revoked an access token', 'Access tokens'],
    ['access_token.all_revoked', 'revoked all access tokens', 'Access tokens'],
    ['plugin.installed', 'installed a plugin', 'Plugins'],
    ['plugin.enabled', 'turned on a plugin', 'Plugins'],
    ['plugin.disabled', 'turned off a plugin', 'Plugins'],
    ['plugin.uninstalled', 'uninstalled a plugin', 'Plugins'],
    ['plugin.data_deleted', 'deleted a plugin’s kept data', 'Plugins'],
    ['plugin.scopes_approved', 'approved a plugin’s new scopes', 'Plugins'],
    ['plugin.scopes_dropped', 'dropped the scopes a plugin no longer asks for', 'Plugins'],
    ['plugin.version_changed', 'took in a new plugin version', 'Plugins'],
    ['plugin.command_run', 'ran a plugin command', 'Plugins'],
    ['plugin.call_run', 'ran a plugin call on a document', 'Plugins'],
    ['plugin.list_action_run', 'ran a plugin list action on documents', 'Plugins'],
    ['plugin.run_stopped', 'stopped a plugin job run', 'Plugins'],
    ['plugin.failed_items_retried', 'tried a plugin job run’s failed items again', 'Plugins'],
    ['event.delivery_retried', 'retried a failed event delivery', 'Organization'],
    ['queue.failed_retried', 'retried every failed item of a queue', 'Organization'],
  ] as const)('shows %s as “%s”, in %s', (name, text, area) => {
    expect(activityText(name)).toBe(text);
    expect(activityArea(name)).toBe(area);
  });

  it('starts the activity with a capital letter for a heading', () => {
    expect(activityTitle('document.deleted_for_good')).toBe('Deleted a document for good');
  });
});

describe('the Activity menu', () => {
  it('lists every area in order, each with its activities in words', () => {
    expect(activityMenu.map(({ area }) => area)).toEqual([
      'Documents',
      'Versions',
      'Folders',
      'Tags',
      'Fields',
      'People',
      'Organization',
      'Sign-in and passwords',
      'Access tokens',
      'Plugins',
    ]);
    expect(activityMenu[1]?.activities).toEqual([
      { name: 'version.added', text: 'Added a new version' },
      { name: 'version.restored', text: 'Restored an older version' },
      { name: 'version.downloaded', text: 'Downloaded a version' },
      { name: 'version.text_saved', text: 'Handed in text found in a version' },
      { name: 'version.text_read', text: 'Read the words in a version' },
      { name: 'version.thumbnail_retried', text: 'Retried a version’s thumbnail' },
      { name: 'version.text_reading_retried', text: 'Retried reading a version’s words' },
    ]);
  });

  it('tells a stored activity name from any other text', () => {
    expect(isActivity('folder.deleted')).toBe(true);
    expect(isActivity('folder.exploded')).toBe(false);
    expect(isActivity('toString')).toBe(false);
  });
});
