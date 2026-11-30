// @vitest-environment jsdom
import {
  type BoundFunctions,
  cleanup,
  type queries,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewAccessToken, ScopeChoice } from '@/access-tokens';
import type { paths } from '@/lib/api/schema.gen';
import { AccessTokens } from './access-tokens';

/** What the fake api is sent, and how it answers making a token: the token made, unless told. */
const api = vi.hoisted(() => ({
  sent: [] as { method: string; path: string; body: unknown }[],
  answer: undefined as { status: number; body: unknown } | undefined,
}));

const secret = 'pst_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefgQ1w2E3';

const made = (name: string): NewAccessToken => ({
  id: 'new-1',
  name,
  hint: secret.slice(-4),
  scopes: ['documents:read'],
  createdAt: '2026-10-19T12:00:00.000Z',
  expiresAt: '2026-11-18T12:00:00.000Z',
  lastUsedAt: null,
  lastUsedIp: null,
  lastUsedProgram: null,
  status: 'working',
  revokedAt: null,
  revokedBy: null,
  token: secret,
});

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const text = await request.text();
        const body = (text ? JSON.parse(text) : undefined) as { name: string } | undefined;
        api.sent.push({ method: request.method, path: new URL(request.url).pathname, body });
        if (api.answer) return Response.json(api.answer.body, { status: api.answer.status });
        return Response.json(made(body?.name ?? ''), { status: 201 });
      },
    }),
}));

const now = new Date(2026, 9, 19, 12, 0, 0);

const memberScopes: ScopeChoice[] = [
  { scope: 'documents:read', words: 'See and download documents' },
  { scope: 'documents:write', words: 'Upload, change and delete documents' },
  {
    scope: 'audit:read',
    words: 'See the audit log',
    blocked: "Your role (Member) can't see the audit log.",
  },
];

const viewerScopes: ScopeChoice[] = [
  { scope: 'documents:read', words: 'See and download documents' },
  {
    scope: 'documents:write',
    words: 'Upload, change and delete documents',
    blocked: "Your role (Viewer) can't change documents.",
  },
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  api.sent = [];
  api.answer = undefined;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Shows the Access tokens section with no tokens yet and opens Make token. */
async function openMake(scopes = memberScopes) {
  render(
    <AccessTokens
      firstPage={{ items: [], nextCursor: null }}
      scopes={scopes}
      email="jane@acme.com"
      you={{ name: 'Jane Doe', role: 'member' }}
    />,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Make token' }));
  return { user, dialog: within(await screen.findByRole('dialog')) };
}

/** Fills the form: `name`, the scopes named, and the password. */
async function fill(
  { user, dialog }: Awaited<ReturnType<typeof openMake>>,
  { name = 'Backup script', scopes = ['documents:read'], password = 'my password' } = {},
) {
  if (name) await user.type(dialog.getByLabelText('Name'), name);
  for (const scope of scopes)
    await user.click(dialog.getByRole('checkbox', { name: new RegExp(scope) }));
  if (password) await user.type(dialog.getByLabelText('Current password'), password);
}

const make = (dialog: BoundFunctions<typeof queries>) =>
  dialog.getByRole('button', { name: 'Make token' });

const longDay = (date: Date) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    .format(date)
    .replace(/\u202f/g, ' ');

describe('the Make token pop-up', () => {
  it('starts on 30 days, reads the end back, and offers no "never"', async () => {
    const { dialog } = await openMake();
    const chips = dialog.getAllByRole('radio').map((chip) => chip.textContent);

    expect(chips).toEqual(['7 days', '30 days', '60 days', '90 days', '1 year', 'Custom date']);
    expect(dialog.getByRole('radio', { name: '30 days' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(
      dialog.getByText(`Ends ${longDay(new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000))}`),
    ).toBeTruthy();
    expect(dialog.queryByText(/never/i)).toBeNull();
  });

  it('greys the scopes the role can’t pick, saying why', async () => {
    const { dialog } = await openMake();
    const audit = dialog.getByRole<HTMLInputElement>('checkbox', { name: /audit:read/ });

    expect(audit.disabled).toBe(true);
    expect(dialog.getByText("Your role (Member) can't see the audit log.")).toBeTruthy();
    expect(
      dialog.getByRole<HTMLInputElement>('checkbox', { name: /documents:write/ }).disabled,
    ).toBe(false);
  });

  it('lets a Viewer pick only documents:read', async () => {
    const opened = await openMake(viewerScopes);
    await fill(opened);
    const enabled = opened.dialog
      .getAllByRole<HTMLInputElement>('checkbox')
      .filter((box) => !box.disabled)
      .map((box) => box.value);

    expect(enabled).toEqual(['documents:read']);
    await opened.user.click(make(opened.dialog));
    expect(api.sent.at(-1)?.body).toMatchObject({ scopes: ['documents:read'] });
  });

  it('sends the name, scopes, 30 days and the password', async () => {
    const opened = await openMake();
    await fill(opened, { name: '  Backup script ', scopes: ['documents:read', 'documents:write'] });
    await opened.user.click(make(opened.dialog));

    expect(api.sent).toEqual([
      {
        method: 'POST',
        path: '/api/v1/access-tokens',
        body: {
          name: 'Backup script',
          scopes: ['documents:read', 'documents:write'],
          expiry: { days: 30 },
          currentPassword: 'my password',
        },
      },
    ]);
  });

  it('asks for a name, a scope and the password before sending', async () => {
    const opened = await openMake();
    await fill(opened, { name: '', scopes: [], password: '' });
    await opened.user.click(make(opened.dialog));

    expect(opened.dialog.getByText("Name can't be empty.")).toBeTruthy();
    expect(opened.dialog.getByText('Pick at least one scope.')).toBeTruthy();
    expect(opened.dialog.getByText('Type your current password.')).toBeTruthy();
    expect(api.sent).toEqual([]);
  });

  it('refuses a name over 100 characters', async () => {
    const opened = await openMake();
    await fill(opened, { name: 'x'.repeat(101) });
    await opened.user.click(make(opened.dialog));

    expect(opened.dialog.getByText('Use at most 100 characters.')).toBeTruthy();
    expect(api.sent).toEqual([]);
  });

  it('caps a custom date at a year away and sends the end of the day picked', async () => {
    const opened = await openMake();
    await fill(opened);
    await opened.user.click(opened.dialog.getByRole('radio', { name: 'Custom date' }));
    await opened.user.type(opened.dialog.getByLabelText('Type a date'), '10/19/2027{Enter}');
    await opened.user.click(make(opened.dialog));

    expect(opened.dialog.getByText('Pick a day at most a year away.')).toBeTruthy();
    expect(api.sent).toEqual([]);

    await opened.user.click(opened.dialog.getByRole('button', { name: 'Change day' }));
    await opened.user.type(opened.dialog.getByLabelText('Type a date'), '10/18/2027{Enter}');
    expect(
      opened.dialog.getByText(`Ends ${longDay(new Date(2027, 9, 18, 23, 59, 59))}`),
    ).toBeTruthy();
    await opened.user.click(make(opened.dialog));

    expect(api.sent.at(-1)?.body).toMatchObject({
      expiry: { until: new Date(2027, 9, 18, 23, 59, 59, 999).toISOString() },
    });
  });

  it('shows a taken name on the name field', async () => {
    api.answer = {
      status: 409,
      body: { code: 'access_token_name_taken', detail: 'You already have a token named this.' },
    };
    const opened = await openMake();
    await fill(opened);
    await opened.user.click(make(opened.dialog));

    const name = opened.dialog.getByLabelText('Name');
    await waitFor(() => {
      expect(name.getAttribute('aria-invalid')).toBe('true');
    });
    expect(opened.dialog.getByText('You already have a token named this.')).toBeTruthy();
  });

  it('refuses a wrong password as the password change does', async () => {
    api.answer = {
      status: 400,
      body: { code: 'wrong_current_password', detail: 'Your current password is incorrect.' },
    };
    const opened = await openMake();
    await fill(opened);
    await opened.user.click(make(opened.dialog));

    expect(await opened.dialog.findByText('Your current password is incorrect.')).toBeTruthy();
  });

  it('says clearly when the limit of working tokens is reached', async () => {
    api.answer = {
      status: 409,
      body: {
        code: 'access_token_limit_reached',
        detail: 'You already have 50 working access tokens. Revoke one you no longer use first.',
      },
    };
    const opened = await openMake();
    await fill(opened);
    await opened.user.click(make(opened.dialog));

    expect(await opened.dialog.findByText('You have too many access tokens')).toBeTruthy();
    expect(
      opened.dialog.getByText(
        'You already have 50 working access tokens. Revoke one you no longer use first.',
      ),
    ).toBeTruthy();
  });
});

describe('the copy-once screen', () => {
  async function makeOne() {
    const opened = await openMake();
    await fill(opened);
    await opened.user.click(make(opened.dialog));
    await opened.dialog.findByText(secret);
    return opened;
  }

  it('shows the token once, with a warning and a curl example', async () => {
    const { dialog } = await makeOne();

    expect(dialog.getByText(/You’ll only see this token once/)).toBeTruthy();
    expect(
      dialog.getByText(
        `curl -H "Authorization: Bearer ${secret}" ${window.location.origin}/api/v1/documents`,
      ),
    ).toBeTruthy();
  });

  it('keeps Done disabled until the token was copied', async () => {
    const { user, dialog } = await makeOne();
    const done = dialog.getByRole('button', { name: 'Done' });

    expect(done.getAttribute('aria-disabled')).toBe('true');
    await user.click(done);
    expect(screen.queryByRole('dialog')).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: 'Copy' }));

    expect(await navigator.clipboard.readText()).toBe(secret);
    expect(done.getAttribute('aria-disabled')).not.toBe('true');
  });

  it('drops the token on Done, listing the new one at the top', async () => {
    const { user, dialog } = await makeOne();
    await user.click(dialog.getByRole('button', { name: 'Copy' }));
    await user.click(dialog.getByRole('button', { name: 'Done' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.body.textContent).not.toContain(secret);
    expect(screen.getAllByRole('row')[1]?.textContent).toContain('Backup script');

    await user.click(screen.getByRole('button', { name: 'Make token' }));
    const again = within(await screen.findByRole('dialog'));
    expect(again.getByLabelText<HTMLInputElement>('Name').value).toBe('');
    expect(document.body.textContent).not.toContain(secret);
  });
});
