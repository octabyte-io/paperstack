import { describe, expect, it } from 'vitest';
import {
  groupByPerson,
  organizationTokensAddress,
  tokenActivityAddress,
} from './organization-access-tokens';
import { tokensAt } from './testing/access-tokens';

const { token } = tokensAt(new Date('2026-10-19T12:00:00.000Z'));

const sara = { membershipId: '5b0c1f4e-0000-4000-8000-000000000001', name: 'Sara', email: 's@x' };
const ali = { membershipId: '5b0c1f4e-0000-4000-8000-000000000002', name: 'Ali', email: 'a@x' };

const of = (person: typeof sara, id: string, page: number) => ({
  token: { ...token(id, id), person },
  page,
});

describe('grouping the loaded tokens by person', () => {
  it('gathers each person’s tokens of one loaded page under them, in the order they first appear', () => {
    const groups = groupByPerson([of(sara, 't1', 0), of(ali, 't2', 0), of(sara, 't3', 0)]);

    expect(groups.map(({ person, tokens }) => [person.name, tokens.map(({ id }) => id)])).toEqual([
      ['Sara', ['t1', 't3']],
      ['Ali', ['t2']],
    ]);
  });

  it('starts new groups for a page loaded with "Show more", so a person can appear again', () => {
    const groups = groupByPerson([of(sara, 't1', 0), of(ali, 't2', 0), of(sara, 't3', 1)]);

    expect(groups.map(({ person, tokens }) => [person.name, tokens.map(({ id }) => id)])).toEqual([
      ['Sara', ['t1']],
      ['Ali', ['t2']],
      ['Sara', ['t3']],
    ]);
  });

  it('gives no groups for no tokens', () => {
    expect(groupByPerson([])).toEqual([]);
  });
});

describe('addresses', () => {
  it('opens Settings → Access tokens, filtered to one person when given', () => {
    expect(organizationTokensAddress()).toBe('/settings/access-tokens');
    expect(organizationTokensAddress(ali.membershipId)).toBe(
      `/settings/access-tokens?person=${ali.membershipId}`,
    );
  });

  it('opens the audit log filtered to what was done with one token', () => {
    expect(tokenActivityAddress('t1')).toBe('/settings/audit-log?accessToken=t1');
  });
});
