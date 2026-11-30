// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import { tokensAt } from '@/testing/access-tokens';
import { AccessTokens } from './access-tokens';

/** What the fake api is sent, and what it answers to a rename or a revoke. */
const api = vi.hoisted(() => ({
  sent: [] as { method: string; path: string; body: string }[],
  answers: new Map<string, { status: number; body?: unknown }>(),
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const url = new URL(request.url);
        api.sent.push({ method: request.method, path: url.pathname, body: await request.text() });
        const answer = api.answers.get(request.method) ?? { status: 500, body: {} };
        return answer.body === undefined
          ? new Response(null, { status: answer.status })
          : Response.json(answer.body, { status: answer.status });
      },
    }),
}));

const now = new Date('2026-10-19T12:00:00.000Z');
const { inDays, token } = tokensAt(now);

const backup = token('t1', 'Backup script', {
  hint: 'x9Yz',
  scopes: ['documents:read', 'tags:write'],
  createdAt: inDays(-10),
  lastUsedAt: new Date(now.getTime() - 20_000).toISOString(),
  lastUsedIp: '203.0.113.24',
  lastUsedProgram: 'python-requests',
});
const expired = token('t3', 'Old sync', { status: 'expired', expiresAt: inDays(-2) });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  api.sent = [];
  api.answers.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function show() {
  render(
    <AccessTokens
      firstPage={{ items: [backup, expired], nextCursor: null }}
      scopes={[]}
      email="mo@acme.com"
      you={{ name: 'Mo Diaz', role: 'member' }}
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

const panel = () => screen.getByRole('dialog', { name: /^Access token/ });

const dayText = (at: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(at));

describe('an access token’s details panel', () => {
  it('opens from a row with the token’s facts, its scopes in plain words and its program', async () => {
    const user = show();

    await user.click(rowOf('Backup script'));

    const details = within(panel());
    expect(panel().getAttribute('aria-label')).toBe('Access token Backup script');
    expect(details.getByRole('heading', { name: 'Backup script' })).toBeTruthy();
    expect(details.getAllByText('pst_…x9Yz').length).toBeGreaterThan(0);
    expect(details.getByText('See and download documents')).toBeTruthy();
    expect(details.getByText('Make and change tags')).toBeTruthy();
    expect(details.getByText('python-requests')).toBeTruthy();
    expect(details.getByText('203.0.113.24')).toBeTruthy();
    expect(details.getByText('Just now')).toBeTruthy();
    for (const fact of ['Made', 'Expires', 'Last used', 'IP', 'Program'])
      expect(details.getByText(fact)).toBeTruthy();
    expect(details.getByRole('button', { name: 'Rename' })).toBeTruthy();
    expect(details.getByRole('button', { name: 'Revoke…' })).toBeTruthy();
  });

  it('renames the token, in the panel and its row', async () => {
    api.answers.set('PATCH', { status: 200, body: { ...backup, name: 'Nightly backup' } });
    const user = show();
    await user.click(rowOf('Backup script'));
    const details = within(panel());

    await user.clear(details.getByLabelText('Name'));
    await user.type(details.getByLabelText('Name'), 'Nightly backup');
    await user.click(details.getByRole('button', { name: 'Rename' }));

    expect(await details.findByRole('heading', { name: 'Nightly backup' })).toBeTruthy();
    expect(api.sent).toEqual([
      { method: 'PATCH', path: '/api/v1/access-tokens/t1', body: '{"name":"Nightly backup"}' },
    ]);
    expect(rowOf('Nightly backup').dataset.token).toBe('t1');
  });

  it('shows a taken name under the name box', async () => {
    api.answers.set('PATCH', {
      status: 409,
      body: { code: 'access_token_name_taken', detail: 'You already have a token named this.' },
    });
    const user = show();
    await user.click(rowOf('Backup script'));
    const details = within(panel());

    await user.clear(details.getByLabelText('Name'));
    await user.type(details.getByLabelText('Name'), 'Scanner inbox');
    await user.click(details.getByRole('button', { name: 'Rename' }));

    expect(await details.findByText('You already have a token named this.')).toBeTruthy();
    expect(details.getByRole('heading', { name: 'Backup script' })).toBeTruthy();
  });

  it('revokes the token after an in-place confirm, and greys its row', async () => {
    api.answers.set('DELETE', { status: 204 });
    const user = show();
    await user.click(rowOf('Backup script'));
    const details = within(panel());

    await user.click(details.getByRole('button', { name: 'Revoke…' }));
    expect(api.sent).toEqual([]);
    await user.click(details.getByRole('button', { name: 'Revoke' }));

    const reason = `Revoked by Mo Diaz (Member) on ${dayText(now.toISOString())}`;
    expect(await details.findByText(reason)).toBeTruthy();
    expect(api.sent).toEqual([{ method: 'DELETE', path: '/api/v1/access-tokens/t1', body: '' }]);
    expect(rowOf('Backup script').dataset.ended).toBe('true');
    expect(within(rowOf('Backup script')).getByText(reason)).toBeTruthy();
    expect(details.queryByRole('button', { name: 'Rename' })).toBeNull();
    expect(details.queryByRole('button', { name: /^Revoke/ })).toBeNull();
  });

  it('backs out of revoking with nothing sent', async () => {
    const user = show();
    await user.click(rowOf('Backup script'));
    const details = within(panel());

    await user.click(details.getByRole('button', { name: 'Revoke…' }));
    await user.click(details.getByRole('button', { name: 'Keep token' }));

    expect(api.sent).toEqual([]);
    expect(rowOf('Backup script').dataset.ended).toBeUndefined();
  });

  it('shows an ended token’s reason and no rename or revoke', async () => {
    const user = show();

    await user.click(rowOf('Old sync'));

    const details = within(panel());
    expect(details.getAllByText(`Expired on ${dayText(expired.expiresAt)}`).length).toBe(1);
    expect(details.getByText('Never used')).toBeTruthy();
    expect(details.queryByLabelText('Name')).toBeNull();
    expect(details.queryByRole('button', { name: /^Revoke/ })).toBeNull();
  });
});
