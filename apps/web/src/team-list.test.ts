import { describe, expect, it } from 'vitest';
import { type Invite, type Membership, teamRows } from './team-list';

const membership = (id: string, role: Membership['role'] = 'member'): Membership => ({
  id,
  userId: `u-${id}`,
  name: `Person ${id}`,
  email: `${id}@example.com`,
  role,
  joinedAt: '2026-10-01T09:00:00.000Z',
  lastSignedInAt: null,
  deactivatedAt: null,
});

const invite = (id: string, status: Invite['status'] = 'pending'): Invite => ({
  id,
  email: `${id}@example.com`,
  role: 'member',
  status,
  invitedBy: { id: 'u-m1', name: 'Person m1' },
  sentAt: '2026-10-01T09:00:00.000Z',
  expiresAt: '2026-10-08T09:00:00.000Z',
});

const people = [membership('m1', 'owner'), membership('m2'), membership('m3')];
const invites = [invite('i3'), invite('i2', 'expired'), invite('i1')];

/** Each row as a short name: the person's or invite's id, or `add` for the invite row. */
const named = (rows: ReturnType<typeof teamRows>) =>
  rows.map((row) =>
    row.kind === 'add' ? 'add' : row.kind === 'membership' ? row.membership.id : row.invite.id,
  );

describe('the Team list', () => {
  it('shows the people in the order they joined, then the invites newest first, then the invite row', () => {
    expect(named(teamRows(people, invites, 'all'))).toEqual([
      'm1',
      'm2',
      'm3',
      'i3',
      'i2',
      'i1',
      'add',
    ]);
  });

  it('shows only the people, then the invite row, under People', () => {
    expect(named(teamRows(people, invites, 'people'))).toEqual(['m1', 'm2', 'm3', 'add']);
  });

  it('shows only the invites, expired ones too, then the invite row, under Invites', () => {
    expect(named(teamRows(people, invites, 'invites'))).toEqual(['i3', 'i2', 'i1', 'add']);
  });

  it('shows only deactivated people, then the invite row, under Deactivated', () => {
    const off = { ...membership('m2'), deactivatedAt: '2026-10-03T10:00:00.000Z' };
    const team = [membership('m1', 'owner'), off, membership('m3')];

    expect(named(teamRows(team, invites, 'deactivated'))).toEqual(['m2', 'add']);
  });

  it('keeps deactivated people under All and People', () => {
    const off = { ...membership('m2'), deactivatedAt: '2026-10-03T10:00:00.000Z' };
    const team = [membership('m1', 'owner'), off, membership('m3')];

    expect(named(teamRows(team, [], 'all'))).toEqual(['m1', 'm2', 'm3', 'add']);
    expect(named(teamRows(team, [], 'people'))).toEqual(['m1', 'm2', 'm3', 'add']);
  });

  it('shows an owner alone just themselves and the invite row', () => {
    expect(named(teamRows([membership('m1', 'owner')], [], 'all'))).toEqual(['m1', 'add']);
    expect(named(teamRows([membership('m1', 'owner')], [], 'invites'))).toEqual(['add']);
  });

  it('marks each row with what it shows', () => {
    expect(teamRows([membership('m1')], [invite('i1')], 'all')).toEqual([
      { kind: 'membership', membership: membership('m1') },
      { kind: 'invite', invite: invite('i1') },
      { kind: 'add' },
    ]);
  });
});
