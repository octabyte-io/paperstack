// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccessTokenPage, ScopeChoice } from '@/access-tokens';
import type { paths } from '@/lib/api/schema.gen';
import { tokensAt } from '@/testing/access-tokens';
import { AccessTokens } from './access-tokens';

/** What the fake api is sent, and the pages it answers by cursor. */
const api = vi.hoisted(() => ({
  sent: [] as { method: string; path: string; query: string }[],
  pages: new Map<string, unknown>(),
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const url = new URL(request.url);
        api.sent.push({ method: request.method, path: url.pathname, query: url.search });
        return Promise.resolve(Response.json(api.pages.get(url.searchParams.get('cursor') ?? '')));
      },
    }),
}));

const now = new Date('2026-10-19T12:00:00.000Z');
const { inDays, token } = tokensAt(now);

const backup = token('t1', 'Backup script', {
  hint: 'x9Yz',
  scopes: ['documents:read', 'documents:write'],
  lastUsedAt: new Date(now.getTime() - 20_000).toISOString(),
  lastUsedIp: '203.0.113.24',
  lastUsedProgram: 'curl',
});
const scanner = token('t2', 'Scanner inbox', { expiresAt: inDays(3) });
const expired = token('t3', 'Old sync', { status: 'expired', expiresAt: inDays(-2) });
const revoked = token('t4', 'Leaked one', {
  status: 'revoked',
  revokedAt: inDays(-3),
  revokedBy: { name: 'Sara Khan', role: 'admin' },
});

const allScopes: ScopeChoice[] = [{ scope: 'documents:read', words: 'See and download documents' }];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  api.sent = [];
  api.pages.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function show(firstPage: AccessTokenPage) {
  render(
    <AccessTokens
      firstPage={firstPage}
      scopes={allScopes}
      email="jane@acme.com"
      you={{ name: 'Jane Doe', role: 'member' }}
    />,
  );
  return userEvent.setup();
}

/** The row of the token named `name`. */
function rowOf(name: string): HTMLElement {
  const row = screen.getAllByRole('row').find((each) => each.textContent.includes(name));
  if (!row) throw new Error(`No row for ${name}`);
  return row;
}

const dayText = (at: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(at));

describe('the Access tokens table', () => {
  it('shows each token with its hint, scopes, last use and expiry', () => {
    show({ items: [backup, scanner], nextCursor: null });
    const row = within(rowOf('Backup script'));

    expect(row.getByText('pst_…x9Yz')).toBeTruthy();
    expect(row.getByText('documents:read')).toBeTruthy();
    expect(row.getByText('documents:write')).toBeTruthy();
    expect(row.getByText('Just now')).toBeTruthy();
    expect(row.getByText('203.0.113.24')).toBeTruthy();
    expect(row.getByText(dayText(backup.expiresAt))).toBeTruthy();
    expect(within(rowOf('Scanner inbox')).getByText('Never used')).toBeTruthy();
    for (const heading of ['Name', 'Scopes', 'Last used', 'Expires'])
      expect(screen.getByRole('columnheader', { name: heading })).toBeTruthy();
  });

  it('tags a working token in its last 7 days as Ending soon', () => {
    show({ items: [backup, scanner], nextCursor: null });

    expect(within(rowOf('Scanner inbox')).queryByText('Ending soon')).toBeTruthy();
    expect(within(rowOf('Backup script')).queryByText('Ending soon')).toBeNull();
  });

  it('greys ended tokens and says why they ended', () => {
    show({ items: [backup, expired, revoked], nextCursor: null });

    expect(rowOf('Old sync').dataset.ended).toBe('true');
    expect(rowOf('Leaked one').dataset.ended).toBe('true');
    expect(rowOf('Backup script').dataset.ended).toBeUndefined();
    expect(
      within(rowOf('Old sync')).getByText(`Expired on ${dayText(expired.expiresAt)}`),
    ).toBeTruthy();
    expect(
      within(rowOf('Leaked one')).getByText(
        `Revoked by Sara Khan (Admin) on ${dayText(inDays(-3))}`,
      ),
    ).toBeTruthy();
    expect(within(rowOf('Old sync')).queryByText('Ending soon')).toBeNull();
  });

  it('says so when there are no tokens yet', () => {
    show({ items: [], nextCursor: null });

    expect(screen.getByText("You haven't made any access tokens yet.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Make token' })).toBeTruthy();
  });

  it('points to the API docs in a new tab, with or without tokens', () => {
    for (const items of [[], [backup]]) {
      show({ items, nextCursor: null });

      const line = screen.getByText(/^Use your token with the API —/);
      expect(line.textContent).toBe('Use your token with the API — read the API docs');
      const docs = within(line).getByRole('link', { name: /read the API docs/ });
      expect(docs.getAttribute('href')).toBe('/api/docs');
      expect(docs.getAttribute('target')).toBe('_blank');
      expect(docs.getAttribute('rel')).toBe('noopener noreferrer');
      cleanup();
    }
  });

  it('shows more tokens a page at a time', async () => {
    api.pages.set('next-page', { items: [expired], nextCursor: null });
    const user = show({ items: [backup, scanner], nextCursor: 'next-page' });

    await user.click(screen.getByRole('button', { name: 'Show more' }));

    expect(await screen.findByText('Old sync')).toBeTruthy();
    expect(api.sent).toEqual([
      { method: 'GET', path: '/api/v1/access-tokens', query: '?cursor=next-page' },
    ]);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });
});
