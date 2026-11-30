import { describe, expect, it } from 'vitest';
import { changeLines } from './audit-changes';
import type { AuditEntry } from './audit-entry';

/** The "What changed" lines of an entry for `activity` about a `kind` with `details`. */
const linesOf = (
  activity: AuditEntry['activity'],
  details: Record<string, unknown>,
  kind: AuditEntry['subject']['kind'] = 'document',
) => changeLines({ activity, subject: { kind, id: 'x1', name: 'Something' }, details });

describe('what an audit entry changed', () => {
  it('shows a title and a file name before → after, and only that the description changed', () => {
    expect(
      linesOf('document.edited', {
        title: { from: 'Invoice March', to: 'Invoice April' },
        fileName: { from: 'invoice-march.pdf', to: 'invoice-april.pdf' },
        description: 'changed',
      }),
    ).toEqual([
      { label: 'Title', from: 'Invoice March', to: 'Invoice April' },
      { label: 'File name', from: 'invoice-march.pdf', to: 'invoice-april.pdf' },
      { label: 'Description', value: 'Changed' },
    ]);
  });

  it('shows a move from folder to folder, the top level as such', () => {
    expect(linesOf('document.moved', { folder: { from: null, to: 'Contracts' } })).toEqual([
      { label: 'Folder', from: 'Top level', to: 'Contracts' },
    ]);
    expect(linesOf('folder.moved', { folder: { from: 'Old', to: null } }, 'folder')).toEqual([
      { label: 'Inside', from: 'Old', to: 'Top level' },
    ]);
  });

  it('shows where an upload went, and where a folder was made or deleted', () => {
    expect(linesOf('document.uploaded', { folder: 'Contracts' })).toEqual([
      { label: 'Folder', value: 'Contracts' },
    ]);
    expect(linesOf('document.uploaded', { folder: null })).toEqual([
      { label: 'Folder', value: 'Top level' },
    ]);
    expect(linesOf('folder.created', { folder: 'Clients' }, 'folder')).toEqual([
      { label: 'Inside', value: 'Clients' },
    ]);
  });

  it('shows the person given access to a folder or taken off it', () => {
    expect(linesOf('folder.person_added', { person: 'Sara Khan' }, 'folder')).toEqual([
      { label: 'Person', value: 'Sara Khan' },
    ]);
    expect(linesOf('folder.person_removed', { person: 'Nadia Rahman' }, 'folder')).toEqual([
      { label: 'Person', value: 'Nadia Rahman' },
    ]);
  });

  it('shows the people a document was limited to, or who was on it before it followed its folder again', () => {
    const people = [
      { person: 'Lena Weber', level: 'view' },
      { person: 'Sara Khan', level: 'manage' },
    ];

    expect(linesOf('document.access_limited', { people })).toEqual([
      {
        label: 'People with access',
        value: 'Lena Weber (Can view), Sara Khan (Can manage access)',
      },
    ]);
    expect(linesOf('document.access_followed', { people })).toEqual([
      { label: 'Had access', value: 'Lena Weber (Can view), Sara Khan (Can manage access)' },
    ]);
    expect(linesOf('document.access_limited', { people: [] })).toEqual([
      { label: 'People with access', value: 'Nobody' },
    ]);
  });

  it('shows the person given access to a document, a level change, and the level someone taken off had', () => {
    expect(linesOf('document.person_added', { person: 'Omar Haddad', level: 'view' })).toEqual([
      { label: 'Person', value: 'Omar Haddad' },
      { label: 'Level', value: 'Can view' },
    ]);
    expect(
      linesOf('document.level_changed', {
        person: 'Omar Haddad',
        userId: 'u7',
        level: { from: 'view', to: 'edit' },
      }),
    ).toEqual([
      { label: 'Person', value: 'Omar Haddad' },
      { label: 'Level', from: 'Can view', to: 'Can edit' },
    ]);
    expect(linesOf('document.person_removed', { person: 'Lena Weber', level: 'view' })).toEqual([
      { label: 'Person', value: 'Lena Weber' },
      { label: 'Level', value: 'Can view' },
    ]);
  });

  it('shows who a move took off a limited document, and off each document inside a moved folder', () => {
    expect(
      linesOf('document.moved', {
        folder: { from: 'Contracts', to: 'Archive' },
        trimmed: ['Lena Weber', 'Omar Haddad'],
      }),
    ).toEqual([
      { label: 'Folder', from: 'Contracts', to: 'Archive' },
      { label: 'Lost access', value: 'Lena Weber, Omar Haddad' },
    ]);
    expect(
      linesOf(
        'folder.moved',
        {
          folder: { from: null, to: 'Archive' },
          trimmed: [
            { document: 'NDA.pdf', people: ['Priya Shah'] },
            { document: 'Salary agreement', people: ['Lena Weber', 'Omar Haddad'] },
          ],
        },
        'folder',
      ),
    ).toEqual([
      { label: 'Inside', from: 'Top level', to: 'Archive' },
      {
        label: 'Lost access',
        value: 'NDA.pdf: Priya Shah; Salary agreement: Lena Weber, Omar Haddad',
      },
    ]);
  });

  it('shows the level a person was given, a level change before → after, and a Default level change', () => {
    expect(
      linesOf('folder.person_added', { person: 'Sara Khan', level: 'upload' }, 'folder'),
    ).toEqual([
      { label: 'Person', value: 'Sara Khan' },
      { label: 'Level', value: 'Can upload' },
    ]);
    expect(
      linesOf(
        'folder.level_changed',
        { person: 'Sara Khan', userId: 'u7', level: { from: 'delete', to: 'manage' } },
        'folder',
      ),
    ).toEqual([
      { label: 'Person', value: 'Sara Khan' },
      { label: 'Level', from: 'Can delete', to: 'Can manage access' },
    ]);
    expect(
      linesOf(
        'organization.default_level_changed',
        { level: { from: 'delete', to: 'view' } },
        'organization',
      ),
    ).toEqual([{ label: 'Default level', from: 'Can delete', to: 'Can view' }]);
  });

  it('shows a filled-in field value before → after, empty and yes/no and lists in words', () => {
    expect(
      linesOf('document.field_set', { field: 'Amount', value: { from: null, to: '1250.5' } }),
    ).toEqual([
      { label: 'Field', value: 'Amount' },
      { label: 'Value', from: 'Empty', to: '1250.5' },
    ]);
    expect(
      linesOf('document.field_set', { field: 'Paid', value: { from: false, to: true } }),
    ).toEqual([
      { label: 'Field', value: 'Paid' },
      { label: 'Value', from: 'No', to: 'Yes' },
    ]);
    expect(
      linesOf('document.field_cleared', {
        field: 'Approvers',
        value: { from: ['Sara Hill', 'Ali Khan'], to: null },
      }),
    ).toEqual([
      { label: 'Field', value: 'Approvers' },
      { label: 'Value', from: 'Sara Hill, Ali Khan', to: 'Empty' },
    ]);
  });

  it('shows a tag added or taken off, and the tags of a bulk change', () => {
    expect(linesOf('document.tag_added', { tag: 'Paid' })).toEqual([
      { label: 'Tag', value: 'Paid' },
    ]);
    expect(
      linesOf(
        'document.tags_changed_in_bulk',
        { added: ['Paid', 'Tax'], removed: [] },
        'organization',
      ),
    ).toEqual([{ label: 'Tags added', value: 'Paid, Tax' }]);
    expect(
      linesOf('document.tags_changed_in_bulk', { added: [], removed: ['Draft'] }, 'organization'),
    ).toEqual([{ label: 'Tags taken off', value: 'Draft' }]);
  });

  it('shows version numbers, the version a restore came from, and whether plugin text was cut', () => {
    expect(linesOf('version.added', { version: 3 })).toEqual([{ label: 'Version', value: '3' }]);
    expect(linesOf('version.restored', { version: 4, restoredFrom: 1 })).toEqual([
      { label: 'Version', value: '4' },
      { label: 'Restored from', value: 'Version 1' },
    ]);
    expect(linesOf('version.text_saved', { version: 2, cut: true })).toEqual([
      { label: 'Version', value: '2' },
      { label: 'Shortened to fit', value: 'Yes' },
    ]);
    expect(linesOf('version.text_read', { version: 1, state: 'read' })).toEqual([
      { label: 'Version', value: '1' },
      { label: 'Words', value: 'Read' },
    ]);
    expect(linesOf('version.text_read', { version: 3, state: 'failed' })).toEqual([
      { label: 'Version', value: '3' },
      { label: 'Words', value: 'Couldn’t be read' },
    ]);
  });

  it('shows a rename, a colour change and a place in the order before → after', () => {
    expect(
      linesOf(
        'tag.edited',
        { name: { from: 'Unpaid', to: 'Open' }, color: { from: 'red', to: 'amber' } },
        'tag',
      ),
    ).toEqual([
      { label: 'Name', from: 'Unpaid', to: 'Open' },
      { label: 'Colour', from: 'Red', to: 'Amber', colors: { from: 'red', to: 'amber' } },
    ]);
    expect(linesOf('option.created', { field: 'Status', color: 'green' }, 'option')).toEqual([
      { label: 'Field', value: 'Status' },
      { label: 'Colour', value: 'Green', colors: { value: 'green' } },
    ]);
    expect(
      linesOf('option.edited', { field: 'Status', place: { from: 1, to: 3 } }, 'option'),
    ).toEqual([
      { label: 'Field', value: 'Status' },
      { label: 'Place in the order', from: '1', to: '3' },
    ]);
  });

  it('shows a field’s type and whether it allows several people', () => {
    expect(linesOf('field.created', { type: 'user', allowMultiple: true }, 'field')).toEqual([
      { label: 'Type', value: 'User' },
      { label: 'Allows several people', value: 'Yes' },
    ]);
    expect(linesOf('field.edited', { allowMultiple: { from: true, to: false } }, 'field')).toEqual([
      { label: 'Allows several people', from: 'Yes', to: 'No' },
    ]);
    expect(linesOf('field.deleted', { type: 'multi_select' }, 'field')).toEqual([
      { label: 'Type', value: 'Multi-select' },
    ]);
  });

  it('shows an invite’s email and role, and a role change before → after', () => {
    expect(linesOf('invite.sent', { email: 'sara@acme.com', role: 'member' }, 'invite')).toEqual([
      { label: 'Email', value: 'sara@acme.com' },
      { label: 'Role', value: 'Member' },
    ]);
    expect(
      linesOf('membership.role_changed', { role: { from: 'viewer', to: 'admin' } }, 'person'),
    ).toEqual([{ label: 'Role', from: 'Viewer', to: 'Admin' }]);
  });

  it('shows the organization’s name and slug before → after', () => {
    expect(
      linesOf(
        'organization.edited',
        { name: { from: 'Acme', to: 'Acme Inc.' }, slug: { from: 'acme', to: 'acme-inc' } },
        'organization',
      ),
    ).toEqual([
      { label: 'Name', from: 'Acme', to: 'Acme Inc.' },
      { label: 'Slug', from: 'acme', to: 'acme-inc' },
    ]);
  });

  it('shows the email typed in a failed sign-in, and which browsers were signed out', () => {
    expect(linesOf('user.sign_in_failed', { email: 'sara@acme.com' }, 'person')).toEqual([
      { label: 'Email typed', value: 'sara@acme.com' },
    ]);
    expect(linesOf('user.other_sessions_signed_out', { browsers: 'all' }, 'person')).toEqual([
      { label: 'Signed out', value: 'All other browsers' },
    ]);
    expect(linesOf('user.other_sessions_signed_out', { browsers: 'one' }, 'person')).toEqual([
      { label: 'Signed out', value: 'One other browser' },
    ]);
  });

  it('shows whose access token was made, its hint, scopes and when it expires', () => {
    const lines = linesOf(
      'access_token.created',
      {
        person: 'Mo Diaz',
        userId: 'u1',
        hint: 'a1b2',
        scopes: ['documents:read', 'tags:write'],
        expiresAt: '2026-07-01T10:00:00.000Z',
      },
      'access_token',
    );

    expect(lines.slice(0, 3)).toEqual([
      { label: 'Person', value: 'Mo Diaz' },
      { label: 'Hint', value: 'pst_…a1b2' },
      { label: 'Scopes', value: 'documents:read, tags:write' },
    ]);
    expect(lines[3]).toEqual({
      label: 'Expires',
      value: expect.stringContaining('2026') as unknown,
    });
    expect(lines[3]).not.toMatchObject({ value: '2026-07-01T10:00:00.000Z' });
  });

  it('shows the version a plugin was installed or uninstalled at, and the scopes approved when turned on', () => {
    expect(linesOf('plugin.installed', { version: '1.0.0' }, 'plugin')).toEqual([
      { label: 'Version', value: '1.0.0' },
    ]);
    expect(
      linesOf(
        'plugin.enabled',
        { version: '1.0.0', approvedScopes: ['documents:read', 'tags:write'] },
        'plugin',
      ),
    ).toEqual([
      { label: 'Version', value: '1.0.0' },
      { label: 'Scopes approved', value: 'documents:read, tags:write' },
    ]);
    expect(linesOf('plugin.uninstalled', { version: '1.0.0' }, 'plugin')).toEqual([
      { label: 'Version', value: '1.0.0' },
    ]);
  });

  it('shows the scopes added or dropped for a plugin, with every scope approved after', () => {
    expect(
      linesOf(
        'plugin.scopes_approved',
        {
          version: '1.1.0',
          scopesAdded: ['tags:write'],
          approvedScopes: ['documents:read', 'tags:write'],
        },
        'plugin',
      ),
    ).toEqual([
      { label: 'Version', value: '1.1.0' },
      { label: 'Scopes added', value: 'tags:write' },
      { label: 'Scopes approved', value: 'documents:read, tags:write' },
    ]);
    expect(
      linesOf(
        'plugin.scopes_dropped',
        { version: '1.2.0', scopesDropped: ['tags:write'], approvedScopes: ['documents:read'] },
        'plugin',
      ),
    ).toEqual([
      { label: 'Version', value: '1.2.0' },
      { label: 'Scopes dropped', value: 'tags:write' },
      { label: 'Scopes approved', value: 'documents:read' },
    ]);
  });

  it('names each changed plugin setting by its label, with the default shown as Default', () => {
    expect(
      linesOf(
        'plugin.settings_changed',
        {
          version: { label: 'Version tag', from: null, to: 'v2' },
          pages: { label: 'Pages', from: 20, to: null },
          loud: { label: 'Loud', from: null, to: true },
        },
        'plugin',
      ),
    ).toEqual([
      { label: 'Version tag', from: 'Default', to: 'v2' },
      { label: 'Pages', from: '20', to: 'Default' },
      { label: 'Loud', from: 'Default', to: 'Yes' },
    ]);
  });

  it('shows a plugin secret only as set, replaced or cleared', () => {
    expect(
      linesOf(
        'plugin.settings_changed',
        {
          apiKey: { label: 'API key', change: 'set' },
          webhookToken: { label: 'Webhook token', change: 'replaced' },
          oldToken: { label: 'Old token', change: 'cleared' },
        },
        'plugin',
      ),
    ).toEqual([
      { label: 'API key', value: 'set' },
      { label: 'Webhook token', value: 'replaced' },
      { label: 'Old token', value: 'cleared' },
    ]);
  });

  it('notes when turning a plugin off left its clean-up step failed, or ran none as it was held off', () => {
    expect(
      linesOf('plugin.disabled', { version: '1.0.0', cleanUpFailed: false }, 'plugin'),
    ).toEqual([
      { label: 'Version', value: '1.0.0' },
      { label: 'Clean-up step failed', value: 'No' },
    ]);
    expect(
      linesOf(
        'plugin.disabled',
        { version: '1.0.0', cleanUpFailed: true, cleanUpProblem: 'The worker isn’t answering.' },
        'plugin',
      ),
    ).toEqual([
      { label: 'Version', value: '1.0.0' },
      { label: 'Clean-up step failed', value: 'Yes' },
      { label: 'Why', value: 'The worker isn’t answering.' },
    ]);
    expect(
      linesOf(
        'plugin.disabled',
        { version: '1.0.0', cleanUpFailed: false, heldOff: true },
        'plugin',
      ),
    ).toEqual([
      { label: 'Version', value: '1.0.0' },
      { label: 'Clean-up step failed', value: 'No' },
      { label: 'Held off, so no clean-up step ran', value: 'Yes' },
    ]);
  });

  it('names the plugins turning a needed plugin off held off', () => {
    expect(
      linesOf(
        'plugin.disabled',
        {
          version: '1.2.0',
          cleanUpFailed: false,
          heldOffDependents: [
            { name: 'smart', displayName: 'AI' },
            { name: 'summaries', displayName: 'Summaries' },
          ],
        },
        'plugin',
      ),
    ).toEqual([
      { label: 'Version', value: '1.2.0' },
      { label: 'Clean-up step failed', value: 'No' },
      { label: 'Held off plugins that need it', value: 'AI, Summaries' },
    ]);
  });

  it('says what became of an uninstalled plugin’s data', () => {
    expect(
      (['kept', 'deleted', 'none'] as const).map((data) =>
        linesOf('plugin.uninstalled', { version: '1.0.0', data }, 'plugin'),
      ),
    ).toEqual([
      [
        { label: 'Version', value: '1.0.0' },
        { label: 'Its data', value: 'Kept' },
      ],
      [
        { label: 'Version', value: '1.0.0' },
        { label: 'Its data', value: 'Deleted for good' },
      ],
      [
        { label: 'Version', value: '1.0.0' },
        { label: 'Its data', value: 'None, it kept no data' },
      ],
    ]);
  });

  it('says whether an install picked up kept data, and how many records a later delete removed', () => {
    expect(linesOf('plugin.installed', { version: '1.0.0', keptData: true }, 'plugin')).toEqual([
      { label: 'Version', value: '1.0.0' },
      { label: 'Kept data picked up', value: 'Yes' },
    ]);
    expect(linesOf('plugin.data_deleted', { records: 2 }, 'plugin')).toEqual([
      { label: 'Records deleted', value: '2' },
    ]);
  });

  it('shows a plugin version taken in from the old version to the new', () => {
    expect(linesOf('plugin.version_changed', { from: '1.0.0', to: '1.1.0' }, 'plugin')).toEqual([
      { label: 'Version', from: '1.0.0', to: '1.1.0' },
    ]);
  });

  it('shows nothing for an entry without details', () => {
    expect(linesOf('document.trashed', {})).toEqual([]);
  });

  it('still shows a detail it has no words for, by its name', () => {
    expect(linesOf('document.edited', { pages: { from: 2, to: 3 }, note: 'kept' })).toEqual([
      { label: 'pages', from: '2', to: '3' },
      { label: 'note', value: 'kept' },
    ]);
  });
});
