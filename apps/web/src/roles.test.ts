import { describe, expect, it } from 'vitest';
import { firstInviteRole, isHigher, roleChoices, roleFacts } from './roles';

describe('every role as the web shows it', () => {
  it('names each role, Owner too', () => {
    expect(
      (['owner', 'admin', 'member', 'viewer'] as const).map((role) => roleFacts(role).name),
    ).toEqual(['Owner', 'Admin', 'Member', 'Viewer']);
  });

  it('orders the roles Owner > Admin > Member > Viewer', () => {
    expect(isHigher('owner', 'admin')).toBe(true);
    expect(isHigher('admin', 'member')).toBe(true);
    expect(isHigher('member', 'viewer')).toBe(true);
    expect(isHigher('viewer', 'member')).toBe(false);
    expect(isHigher('member', 'member')).toBe(false);
  });
});

describe('the roles the role picker offers', () => {
  it('lists Admin, Member and Viewer with their one-line summaries, never Owner', () => {
    expect(roleChoices).toEqual([
      {
        role: 'admin',
        name: 'Admin',
        summary: 'Everything: documents, team, roles and settings.',
      },
      { role: 'member', name: 'Member', summary: 'View, download and upload documents.' },
      { role: 'viewer', name: 'Viewer', summary: 'Only view and download documents.' },
    ]);
  });

  it('starts an invite on Member', () => {
    expect(firstInviteRole).toBe('member');
  });
});
