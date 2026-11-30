import { describe, expect, it } from 'vitest';
import type { AuditEntry } from './audit-entry';
import { filterChips, jumpsFrom, namesIn } from './audit-filter-chips';
import { activityMenu } from './audit-activities';

const sara = '0190a1b2-c3d4-7e5f-8a9b-0000000000b1';
const lease = '0190a1b2-c3d4-7e5f-8a9b-0000000000d1';
const emptiedId = '0190a1b2-c3d4-7e5f-8a9b-0000000000e1';

const emptied: AuditEntry = {
  id: emptiedId,
  happenedAt: '2026-10-17T15:38:12.000Z',
  activity: 'trash.emptied',
  doer: {
    kind: 'person',
    userId: sara,
    name: 'Sara Hill',
    email: 'sara@acme.com',
    pluginName: null,
    pluginVersion: null,
  },
  subject: { kind: 'organization', id: 'o1', name: 'Acme Inc.' },
  details: {},
  causedBy: null,
  startedCount: 5,
  ip: '203.0.113.5',
  userAgent: null,
  browser: null,
  os: null,
  accessToken: null,
  throughPlugin: null,
  fromCommandLine: false,
};

const deleted: AuditEntry = {
  ...emptied,
  id: '0190a1b2-c3d4-7e5f-8a9b-0000000000e2',
  activity: 'document.deleted_for_good',
  subject: { kind: 'document', id: lease, name: 'Lease 2026.pdf' },
  causedBy: emptiedId,
  startedCount: 0,
};

const texts = (chips: ReturnType<typeof filterChips>) => chips.map(({ text }) => text);

describe('the chips of the audit log’s filters', () => {
  it('shows each chosen filter with its value, named from the entries the page has', () => {
    const chips = filterChips(
      {
        doer: sara,
        activities: ['document.trashed', 'folder.deleted'],
        from: '2026-10-12',
        subject: lease,
        causedBy: emptiedId,
      },
      namesIn([emptied, deleted]),
      '2026-10-18',
    );

    expect(texts(chips)).toEqual([
      'Person: Sara Hill',
      'Activity: Moved a document to the trash',
      'Activity: Deleted a folder',
      'Dates: Last 7 days',
      'Document: Lease 2026.pdf',
      'Part of: Sara Hill emptied the trash',
    ]);
  });

  it('takes out just its own filter with its ×', () => {
    const chips = filterChips(
      { doer: 'me', activities: ['document.trashed', 'folder.deleted'], to: '2026-10-02' },
      namesIn([]),
      '2026-10-18',
    );

    expect(chips.map(({ without }) => without)).toEqual([
      { activities: ['document.trashed', 'folder.deleted'], to: '2026-10-02' },
      { doer: 'me', activities: ['folder.deleted'], to: '2026-10-02' },
      { doer: 'me', activities: ['document.trashed'], to: '2026-10-02' },
      { doer: 'me', activities: ['document.trashed', 'folder.deleted'] },
    ]);
    expect(texts(chips)).toEqual([
      'Person: Me',
      'Activity: Moved a document to the trash',
      'Activity: Deleted a folder',
      'Dates: To 2 Oct',
    ]);
  });

  it('shows a whole area ticked as one chip', () => {
    const folders = activityMenu.find(({ area }) => area === 'Folders')?.activities ?? [];
    const chips = filterChips(
      { activities: [...folders.map(({ name }) => name), 'tag.created'] },
      namesIn([]),
      undefined,
    );

    expect(texts(chips)).toEqual(['Activity: Folders (all)', 'Activity: Made a tag']);
    expect(chips[0]?.without).toEqual({ activities: ['tag.created'] });
  });

  it('names the fixed doers, and says so when a person or thing isn’t in the entries', () => {
    expect(texts(filterChips({ doer: 'system', activities: [] }, namesIn([]), undefined))).toEqual([
      'Person: System',
    ]);
    expect(
      texts(filterChips({ doer: 'not_signed_in', activities: [] }, namesIn([]), undefined)),
    ).toEqual(['Person: Not signed in']);
    expect(
      texts(
        filterChips(
          { doer: sara, activities: [], subject: lease, causedBy: emptiedId },
          namesIn([]),
          undefined,
        ),
      ),
    ).toEqual(['Person: someone', 'About one thing', 'Part of another entry']);
  });

  it('names an access token by the name and hint an entry saved for it', () => {
    const backup = {
      id: '0190a1b2-c3d4-7e5f-8a9b-0000000000f1',
      name: 'Backup script',
      hint: 'a1b2',
    };
    const filter = { activities: [], doer: sara, accessToken: backup.id };

    expect(texts(filterChips(filter, namesIn([]), undefined))).toEqual([
      'Person: someone',
      'Done with one access token',
    ]);
    const chips = filterChips(filter, namesIn([{ ...deleted, accessToken: backup }]), undefined);
    expect(texts(chips)).toEqual(['Person: Sara Hill', 'Token: Backup script (pst_…a1b2)']);
    expect(chips.map(({ without }) => without)).toEqual([
      { activities: [], accessToken: backup.id },
      { activities: [], doer: sara },
    ]);
    expect(jumpsFrom({ ...deleted, accessToken: backup }).map(({ text }) => text)).toContain(
      'Show everything done with this token',
    );
  });
});

describe('the jumps from one entry', () => {
  it('lists the entries it started, everything by its doer and everything about its subject', () => {
    expect(jumpsFrom(emptied)).toEqual([
      { text: 'Show the 5 entries this started', filter: { activities: [], causedBy: emptiedId } },
      { text: 'Everything by this person', filter: { activities: [], doer: sara } },
      { text: 'Everything about the organization', filter: { activities: [], subject: 'o1' } },
    ]);
    expect(jumpsFrom(deleted).map(({ text }) => text)).toEqual([
      'Everything by this person',
      'Everything about this document',
    ]);
  });

  it('says one entry started, and jumps to System and to people not signed in', () => {
    expect(jumpsFrom({ ...emptied, startedCount: 1 })[0]?.text).toBe(
      'Show the 1 entry this started',
    );
    const system = {
      kind: 'system' as const,
      userId: null,
      name: null,
      email: null,
      pluginName: null,
      pluginVersion: null,
    };
    expect(jumpsFrom({ ...deleted, doer: system })[0]).toEqual({
      text: 'Everything by System',
      filter: { activities: [], doer: 'system' },
    });
  });

  it('offers no subject jump for a plugin, which is named rather than given an id', () => {
    const installed: AuditEntry = {
      ...emptied,
      activity: 'plugin.installed',
      startedCount: 0,
      subject: { kind: 'plugin', id: 'hello', name: 'Hello' },
    };
    expect(jumpsFrom(installed).map(({ text }) => text)).toEqual(['Everything by this person']);
  });

  it('offers no subject jump for a failed sign-in with an email nobody has', () => {
    const failed: AuditEntry = {
      ...deleted,
      activity: 'user.sign_in_failed',
      causedBy: null,
      doer: {
        kind: 'not_signed_in',
        userId: null,
        name: null,
        email: null,
        pluginName: null,
        pluginVersion: null,
      },
      subject: { kind: 'person', id: '', name: 'who@where.example' },
    };
    expect(jumpsFrom(failed)).toEqual([
      {
        text: 'Everything by someone not signed in',
        filter: { activities: [], doer: 'not_signed_in' },
      },
    ]);
  });
});
