// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { OrganizationAccessToken, TokenPerson } from '@/organization-access-tokens';
import { tokensAt } from '@/testing/access-tokens';
import { fakeScreenWidth } from '@/testing/screen-width';
import { OrganizationAccessTokens } from './organization-access-tokens';

/** What the fake api is sent, and what it answers to each method. */
const api = vi.hoisted(() => ({
  sent: [] as { method: string; address: string }[],
  answers: new Map<string, { status: number; body?: unknown }>(),
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const url = new URL(request.url);
        api.sent.push({ method: request.method, address: url.pathname + url.search });
        const answer = api.answers.get(request.method) ?? { status: 500, body: {} };
        return Promise.resolve(
          answer.body === undefined
            ? new Response(null, { status: answer.status })
            : Response.json(answer.body, { status: answer.status }),
        );
      },
    }),
}));

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const now = new Date('2026-10-19T12:00:00.000Z');
const { inDays, token } = tokensAt(now);

const sara: TokenPerson = {
  membershipId: '5b0c1f4e-0000-4000-8000-000000000001',
  name: 'Sara Khan',
  email: 'sara@acme.com',
};
const ali: TokenPerson = {
  membershipId: '5b0c1f4e-0000-4000-8000-000000000002',
  name: 'Ali Hassan',
  email: 'ali@acme.com',
};

const of = (
  person: TokenPerson,
  id: string,
  name: string,
  fields: Partial<OrganizationAccessToken> = {},
): OrganizationAccessToken => ({ ...token(id, name, fields), person });

const backup = of(ali, 't1', 'Backup script', {
  hint: 'x9Yz',
  scopes: ['documents:read', 'tags:write'],
  createdAt: inDays(-3),
  lastUsedProgram: 'curl',
});
const scanner = of(sara, 't2', 'Scanner inbox', { createdAt: inDays(-4) });
const sync = of(ali, 't3', 'Old sync', {
  status: 'expired',
  createdAt: inDays(-40),
  expiresAt: inDays(-2),
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  api.sent = [];
  api.answers.clear();
  router.push.mockClear();
  fakeScreenWidth(false);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function show(person?: TokenPerson, items = [backup, scanner, sync]) {
  render(
    <OrganizationAccessTokens
      firstPage={{ items, nextCursor: null }}
      people={[sara, ali]}
      person={person}
      you={{ name: 'Sara Khan', role: 'owner' }}
    />,
  );
  return userEvent.setup();
}

/** The row of the token named `name`. */
function rowOf(name: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((each) => each.dataset.token !== undefined && each.textContent.includes(name));
  if (!row) throw new Error(`No row for ${name}`);
  return row;
}

const panel = () => screen.getByRole('dialog', { name: /^Access token/ });

const dayText = (at: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(at));

describe('Settings → Access tokens', () => {
  it('groups the loaded tokens by person, each group naming the person and their email', () => {
    show();

    const groups = screen.getAllByRole('rowgroup', { name: /tokens$/ });
    expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual([
      'Ali Hassan’s tokens',
      'Sara Khan’s tokens',
    ]);
    const aliGroup = within(groups[0] as HTMLElement);
    expect(aliGroup.getByText('ali@acme.com')).toBeTruthy();
    expect(
      aliGroup
        .getAllByRole('row')
        .filter((row) => row.dataset.token !== undefined)
        .map((row) => row.dataset.token),
    ).toEqual(['t1', 't3']);
  });

  it('starts new groups for the tokens "Show more" loads, asking for the next page', async () => {
    const older = of(ali, 't9', 'Older script', { createdAt: inDays(-60) });
    api.answers.set('GET', { status: 200, body: { items: [older], nextCursor: null } });
    render(
      <OrganizationAccessTokens
        firstPage={{ items: [backup, scanner], nextCursor: 'c1' }}
        people={[sara, ali]}
        person={undefined}
        you={{ name: 'Sara Khan', role: 'owner' }}
      />,
    );
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Show more' }));

    expect(await screen.findByText('Older script')).toBeTruthy();
    expect(api.sent).toEqual([
      { method: 'GET', address: '/api/v1/organization/access-tokens?cursor=c1' },
    ]);
    expect(
      screen
        .getAllByRole('rowgroup', { name: /tokens$/ })
        .map((group) => group.getAttribute('aria-label')),
    ).toEqual(['Ali Hassan’s tokens', 'Sara Khan’s tokens', 'Ali Hassan’s tokens']);
  });

  it('shows each token’s made day, never the token itself, and greys ended ones', () => {
    show();

    expect(within(rowOf('Backup script')).getByText(dayText(backup.createdAt))).toBeTruthy();
    expect(within(rowOf('Backup script')).getByText('pst_…x9Yz')).toBeTruthy();
    expect(rowOf('Old sync').dataset.ended).toBe('true');
    expect(rowOf('Backup script').dataset.ended).toBeUndefined();
  });

  it('links each token to the audit log filtered to what was done with it', () => {
    show();

    const link = within(rowOf('Backup script')).getByRole('link', { name: 'See its activity' });
    expect(link.getAttribute('href')).toBe('/settings/audit-log?accessToken=t1');
  });

  it('offers "Revoke…" on each working token’s row only', () => {
    show();

    expect(within(rowOf('Backup script')).getByRole('button', { name: 'Revoke…' })).toBeTruthy();
    expect(within(rowOf('Scanner inbox')).getByRole('button', { name: 'Revoke…' })).toBeTruthy();
    expect(within(rowOf('Old sync')).queryByRole('button', { name: 'Revoke…' })).toBeNull();
  });

  it('revokes a token from its row after an in-place confirm, without opening its details', async () => {
    api.answers.set('DELETE', { status: 204 });
    const user = show();

    await user.click(within(rowOf('Backup script')).getByRole('button', { name: 'Revoke…' }));
    expect(api.sent).toEqual([]);
    const confirm = within(rowOf('Backup script')).getByRole('group', {
      name: 'Revoke "Backup script"?',
    });
    await user.click(within(confirm).getByRole('button', { name: 'Revoke' }));

    expect(api.sent).toEqual([
      { method: 'DELETE', address: '/api/v1/organization/access-tokens/t1' },
    ]);
    await vi.waitFor(() => {
      expect(rowOf('Backup script').dataset.ended).toBe('true');
    });
    expect(within(rowOf('Backup script')).getByText(/Revoked by Sara Khan \(Owner\)/)).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: /^Access token/ })).toBeNull();
  });

  it('says why on the row when revoking from it fails, and changes nothing', async () => {
    const user = show();

    await user.click(within(rowOf('Backup script')).getByRole('button', { name: 'Revoke…' }));
    await user.click(within(rowOf('Backup script')).getByRole('button', { name: 'Revoke' }));

    expect(await within(rowOf('Backup script')).findByText('Not revoked')).toBeTruthy();
    expect(rowOf('Backup script').dataset.ended).toBeUndefined();
  });

  it('filters to one person from the Person menu, and back to everyone with Clear', async () => {
    const user = show();

    await user.click(screen.getByRole('button', { name: 'Person' }));
    await user.click(screen.getByRole('option', { name: /Ali Hassan/ }));

    expect(router.push).toHaveBeenCalledWith(`/settings/access-tokens?person=${ali.membershipId}`);
  });

  it('clears the person filter', async () => {
    const user = show(ali, [backup, sync]);

    await user.click(screen.getByRole('button', { name: 'Person: Ali Hassan' }));
    await user.click(screen.getByRole('button', { name: 'Clear' }));

    expect(router.push).toHaveBeenCalledWith('/settings/access-tokens');
  });

  it('offers "Revoke all" only when filtered to one person', () => {
    show();

    expect(screen.queryByRole('button', { name: /Revoke all/ })).toBeNull();
  });

  it('revokes all of the person’s tokens after a confirm, greying their working ones', async () => {
    api.answers.set('DELETE', { status: 204 });
    const user = show(ali, [backup, sync]);

    await user.click(screen.getByRole('button', { name: 'Revoke all…' }));
    expect(api.sent).toEqual([]);
    const confirm = screen.getByRole('group', { name: 'Revoke all of Ali Hassan’s tokens?' });
    await user.click(within(confirm).getByRole('button', { name: 'Revoke all' }));

    expect(api.sent).toEqual([
      {
        method: 'DELETE',
        address: `/api/v1/organization/access-tokens?person=${ali.membershipId}`,
      },
    ]);
    await vi.waitFor(() => {
      expect(rowOf('Backup script').dataset.ended).toBe('true');
    });
    expect(within(rowOf('Backup script')).getByText(/Revoked by Sara Khan \(Owner\)/)).toBeTruthy();
    expect(within(rowOf('Old sync')).getByText(/^Expired on/)).toBeTruthy();
  });

  it('says why when revoking all fails, and changes nothing', async () => {
    api.answers.set('DELETE', {
      status: 404,
      body: {
        type: 'about:blank',
        title: 'Not found',
        status: 404,
        code: 'membership_not_found',
        detail: 'No such person.',
      },
    });
    const user = show(ali, [backup]);

    await user.click(screen.getByRole('button', { name: 'Revoke all…' }));
    await user.click(screen.getByRole('button', { name: 'Revoke all' }));

    expect(await screen.findByText('Not revoked')).toBeTruthy();
    expect(rowOf('Backup script').dataset.ended).toBeUndefined();
  });
});

describe('a token’s details panel in Settings', () => {
  it('opens from a row with whose it is, its facts, its scopes and "See its activity"', async () => {
    const user = show();

    await user.click(rowOf('Backup script'));

    const details = within(panel());
    expect(details.getByRole('heading', { name: 'Backup script' })).toBeTruthy();
    expect(details.getByText('Ali Hassan')).toBeTruthy();
    expect(details.getByText('ali@acme.com')).toBeTruthy();
    expect(details.getByText('Make and change tags')).toBeTruthy();
    expect(details.getByText('curl')).toBeTruthy();
    expect(details.getByRole('link', { name: 'See its activity' }).getAttribute('href')).toBe(
      '/settings/audit-log?accessToken=t1',
    );
    expect(details.queryByRole('button', { name: 'Rename' })).toBeNull();
  });

  it('revokes the token after an in-place confirm, through the organization’s endpoint', async () => {
    api.answers.set('DELETE', { status: 204 });
    const user = show();
    await user.click(rowOf('Backup script'));
    const details = within(panel());

    await user.click(details.getByRole('button', { name: 'Revoke…' }));
    await user.click(details.getByRole('button', { name: 'Revoke' }));

    expect(api.sent).toEqual([
      { method: 'DELETE', address: '/api/v1/organization/access-tokens/t1' },
    ]);
    await vi.waitFor(() => {
      expect(rowOf('Backup script').dataset.ended).toBe('true');
    });
    expect(details.getByText(/Revoked by Sara Khan \(Owner\)/)).toBeTruthy();
  });
});
