import { describe, expect, it } from 'vitest';
import {
  auditFilterAddress,
  auditListQuery,
  datesLabel,
  isFiltered,
  periodFilter,
  readAuditFilter,
} from './audit-log-filter';

const sara = '0190a1b2-c3d4-7e5f-8a9b-0000000000b1';
const lease = '0190a1b2-c3d4-7e5f-8a9b-0000000000d1';
const emptied = '0190a1b2-c3d4-7e5f-8a9b-0000000000e1';
const backup = '0190a1b2-c3d4-7e5f-8a9b-0000000000f1';

describe('the audit log’s filters in the address', () => {
  it('reads every filter from the address and writes it back the same', () => {
    const address =
      `/settings/audit-log?doer=${sara}&activity=document.trashed&activity=folder.deleted` +
      `&from=2026-10-01&to=2026-10-18&subject=${lease}&causedBy=${emptied}&accessToken=${backup}`;
    const filter = readAuditFilter({
      doer: sara,
      activity: ['document.trashed', 'folder.deleted'],
      from: '2026-10-01',
      to: '2026-10-18',
      subject: lease,
      causedBy: emptied,
      accessToken: backup.toUpperCase(),
    });

    expect(filter).toEqual({
      doer: sara,
      activities: ['document.trashed', 'folder.deleted'],
      from: '2026-10-01',
      to: '2026-10-18',
      subject: lease,
      causedBy: emptied,
      accessToken: backup,
    });
    expect(auditFilterAddress(filter)).toBe(address);
  });

  it('is the bare page with no filter', () => {
    expect(readAuditFilter({})).toEqual({ activities: [] });
    expect(auditFilterAddress({ activities: [] })).toBe('/settings/audit-log');
    expect(isFiltered({ activities: [] })).toBe(false);
    expect(isFiltered({ activities: [], causedBy: emptied })).toBe(true);
  });

  it('takes the fixed doers, a plugin by its name, and ids in any case as lower case', () => {
    expect(readAuditFilter({ doer: 'me' }).doer).toBe('me');
    expect(readAuditFilter({ doer: 'system' }).doer).toBe('system');
    expect(readAuditFilter({ doer: 'not_signed_in' }).doer).toBe('not_signed_in');
    expect(readAuditFilter({ doer: sara.toUpperCase() }).doer).toBe(sara);
    expect(readAuditFilter({ doer: 'plugin:auto-tag' }).doer).toBe('plugin:auto-tag');
    expect(readAuditFilter({ doer: 'plugin:' }).doer).toBeUndefined();
    expect(readAuditFilter({ subject: lease.toUpperCase() }).subject).toBe(lease);
  });

  it('leaves out what the api would refuse: unknown activities, odd ids, days that aren’t days', () => {
    expect(
      readAuditFilter({
        doer: 'everyone',
        activity: ['folder.exploded', 'tag.created', 'tag.created'],
        from: '2026-02-30',
        to: 'yesterday',
        subject: '../setup',
        causedBy: ['nope', emptied],
      }),
    ).toEqual({ activities: ['tag.created'] });
  });

  it('drops a To day before the From day', () => {
    expect(readAuditFilter({ from: '2026-10-10', to: '2026-10-01' })).toEqual({
      activities: [],
      from: '2026-10-10',
    });
  });

  it('asks the api with the same filters, in the viewer’s time zone', () => {
    expect(
      auditListQuery(
        { doer: 'me', activities: ['tag.created'], from: '2026-10-01', causedBy: emptied },
        'Asia/Karachi',
      ),
    ).toEqual({
      doer: 'me',
      activity: ['tag.created'],
      from: '2026-10-01',
      causedBy: emptied,
      tz: 'Asia/Karachi',
    });
    expect(auditListQuery({ activities: [] }, undefined)).toEqual({});
  });
});

describe('the Dates filter', () => {
  const today = '2026-10-18';

  it('starts Today, Last 7 days and Last 30 days on the right day, with no end', () => {
    const none = { activities: [], to: '2026-10-02' };
    expect(periodFilter(none, 'today', today)).toEqual({ activities: [], from: '2026-10-18' });
    expect(periodFilter(none, 'last7', today)).toEqual({ activities: [], from: '2026-10-12' });
    expect(periodFilter(none, 'last30', today)).toEqual({ activities: [], from: '2026-09-19' });
  });

  it('names a period while it still matches today, else the days', () => {
    expect(datesLabel({ activities: [], from: '2026-10-12' }, today)).toBe('Last 7 days');
    expect(datesLabel({ activities: [], from: '2026-10-18' }, today)).toBe('Today');
    expect(datesLabel({ activities: [], from: '2026-10-12' }, '2026-10-19')).toBe('From 12 Oct');
    expect(datesLabel({ activities: [], from: '2026-10-12' }, undefined)).toBe('From 12 Oct 2026');
    expect(datesLabel({ activities: [], to: '2026-10-02' }, today)).toBe('To 2 Oct');
    expect(datesLabel({ activities: [], from: '2025-12-30', to: '2026-01-02' }, today)).toBe(
      '30 Dec 2025 – 2 Jan',
    );
    expect(datesLabel({ activities: [] }, today)).toBeUndefined();
  });
});
