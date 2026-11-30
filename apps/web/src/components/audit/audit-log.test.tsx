// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditEntry } from '@/audit-entry';
import type { paths } from '@/lib/api/schema.gen';
import { expectLearnMore } from '@/testing/learn-more';
import { fakeScreenWidth } from '@/testing/screen-width';
import { AuditLog } from './audit-log';

/** The list addresses the fake api was asked for. */
const asked = vi.hoisted(() => [] as string[]);
/** What the fake api answers for the page after the first. */
const olderPage = vi.hoisted(() => ({ items: [] as unknown[], nextCursor: null }));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const url = new URL(request.url);
        asked.push(url.pathname + url.search);
        return Promise.resolve(Response.json(olderPage));
      },
    }),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const renamed: AuditEntry = {
  id: '0190a1b2-c3d4-7e5f-8a9b-0000000000a2',
  happenedAt: '2026-10-17T15:38:12.000Z',
  activity: 'document.edited',
  doer: {
    kind: 'person',
    userId: 'u2',
    name: 'Daniel Reyes',
    email: 'daniel@harborpine.example',
    pluginName: null,
    pluginVersion: null,
  },
  subject: { kind: 'document', id: 'd1', name: 'Lease 2026 – Pier 4.pdf' },
  details: { title: { from: 'Lease 2026', to: 'Lease 2026 – Pier 4' } },
  causedBy: null,
  startedCount: 0,
  ip: '203.0.113.5',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0',
  browser: 'Firefox',
  os: 'Windows',
  accessToken: null,
  throughPlugin: null,
  fromCommandLine: false,
};

const cleanedUp: AuditEntry = {
  ...renamed,
  id: '0190a1b2-c3d4-7e5f-8a9b-0000000000a1',
  happenedAt: '2026-10-15T03:00:00.000Z',
  activity: 'trash.cleaned_up',
  doer: {
    kind: 'system',
    userId: null,
    name: null,
    email: null,
    pluginName: null,
    pluginVersion: null,
  },
  subject: { kind: 'organization', id: 'o1', name: 'Acme Inc.' },
  details: {},
  startedCount: 5,
  ip: null,
  userAgent: null,
  browser: null,
  os: null,
};

const roleChanged: AuditEntry = {
  ...renamed,
  id: '0190a1b2-c3d4-7e5f-8a9b-00000000009f',
  happenedAt: '2026-10-12T09:00:00.000Z',
  activity: 'membership.role_changed',
  subject: { kind: 'person', id: 'u3', name: 'Sara Hill' },
  details: { role: { from: 'viewer', to: 'admin' } },
};

/** The rows of the audit log as shown, each as its text. */
const rows = () =>
  within(screen.getByRole('table', { name: 'Audit log' }))
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.textContent);

const panel = () => screen.getByRole('dialog', { name: /^Audit entry/ });

/** The text of the panel's line named `name` (its value cell). */
const fact = (name: string) =>
  within(panel()).getByText(name, { selector: 'dt' }).nextElementSibling?.textContent;

beforeEach(() => {
  fakeScreenWidth(false);
  asked.length = 0;
  olderPage.items = [];
  window.history.replaceState(null, '', '/settings/audit-log');
});

afterEach(cleanup);

describe('the audit log', () => {
  it('links to the Audit log page of the User guide', () => {
    render(<AuditLog firstPage={{ items: [renamed], nextCursor: null }} />);

    expectLearnMore(document.body, { topic: 'the audit log', page: 'user/audit-log.md' });
  });

  it('loads older entries under the shown ones with "Show older entries", until there are none', async () => {
    olderPage.items = [roleChanged];
    render(<AuditLog firstPage={{ items: [renamed, cleanedUp], nextCursor: 'page-2' }} />);

    await userEvent.click(screen.getByRole('button', { name: 'Show older entries' }));

    expect(asked).toEqual(['/api/v1/audit-entries?cursor=page-2']);
    expect(await screen.findByText('Changed a role')).toBeTruthy();
    expect(rows()).toHaveLength(3);
    expect(rows()[2]).toContain('Changed a role');
    expect(screen.queryByRole('button', { name: 'Show older entries' })).toBeNull();
  });

  it('opens an entry in the floating details panel, with everything it says, and its address', async () => {
    render(<AuditLog firstPage={{ items: [renamed, cleanedUp], nextCursor: null }} />);

    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);

    expect(panel().getAttribute('aria-label')).toBe('Audit entry: Edited a document’s details');
    expect(fact('When')).toMatch(/2026.*\d{1,2}:\d{2}:\d{2}/);
    expect(fact('Who')).toBe('DRDaniel Reyesdaniel@harborpine.example');
    expect(fact('Activity')).toBe('Edited a document’s detailsdocument.edited');
    expect(fact('Document')).toBe('Lease 2026 – Pier 4.pdf');
    expect(within(panel()).getByText('What changed')).toBeTruthy();
    expect(fact('Title')).toBe('Lease 2026Lease 2026 – Pier 4');
    expect(within(panel()).getByLabelText('to')).toBeTruthy();
    expect(fact('IP address')).toBe('203.0.113.5');
    expect(fact('Browser')).toBe('Firefox on Windows');
    expect(within(panel()).getByText(renamed.userAgent ?? '')).toBeTruthy();
    expect(window.location.search).toBe(`?entry=${renamed.id}`);
  });

  it('names the access token an entry was made through, beside the doer and in the panel', async () => {
    const throughToken: AuditEntry = {
      ...renamed,
      accessToken: { id: 't1', name: 'Backup script', hint: 'a1b2' },
    };
    render(<AuditLog firstPage={{ items: [throughToken, roleChanged], nextCursor: null }} />);

    expect(rows()[0]).toContain("Daniel Reyes · via token 'Backup script' (pst_…a1b2)");
    expect(rows()[1]).not.toContain('via token');

    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);

    expect(fact('Who')).toBe(
      "DRDaniel Reyesdaniel@harborpine.example· via token 'Backup script' (pst_…a1b2)",
    );
  });

  it('names the plugin whose screen an entry was made through, beside the person and in the panel', async () => {
    const throughScreen: AuditEntry = { ...renamed, throughPlugin: 'word-count' };
    render(<AuditLog firstPage={{ items: [throughScreen, roleChanged], nextCursor: null }} />);

    expect(rows()[0]).toContain("Daniel Reyes · through plugin 'word-count'");
    expect(rows()[1]).not.toContain('through plugin');

    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);

    expect(fact('Who')).toBe(
      "DRDaniel Reyesdaniel@harborpine.example· through plugin 'word-count'",
    );
  });

  it('shows a role change before → after in words', async () => {
    render(<AuditLog firstPage={{ items: [roleChanged], nextCursor: null }} />);

    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);

    expect(fact('Role')).toBe('ViewerAdmin');
    expect(fact('Person')).toBe('Sara Hill');
  });

  it('shows a person’s level on a folder before → after in words', async () => {
    const levelChanged: AuditEntry = {
      ...renamed,
      activity: 'folder.level_changed',
      subject: { kind: 'folder', id: 'f1', name: 'Contracts' },
      details: { person: 'Sara Hill', userId: 'u3', level: { from: 'edit', to: 'view' } },
    };
    render(<AuditLog firstPage={{ items: [levelChanged], nextCursor: null }} />);

    expect(rows()[0]).toContain('Changed someone’s level on a folder');
    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);

    expect(fact('Folder')).toBe('Contracts');
    expect(fact('Person')).toBe('Sara Hill');
    expect(fact('Level')).toBe('Can editCan view');
    expect(within(panel()).queryByText('userId')).toBeNull();
  });

  it('says an entry by System came from no browser, and shows no "What changed" without changes', async () => {
    render(<AuditLog firstPage={{ items: [cleanedUp], nextCursor: null }} />);

    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);

    expect(fact('Who')).toBe('System');
    expect(
      within(panel()).getByText('Done by PaperStack itself, not from a browser.'),
    ).toBeTruthy();
    expect(within(panel()).queryByText('What changed')).toBeNull();
  });

  it.each(['light', 'dark'])(
    "marks an entry made on the server's command line, in the row and the panel, in %s mode",
    async (theme) => {
      document.documentElement.dataset.theme = theme;
      const printed: AuditEntry = {
        ...cleanedUp,
        activity: 'user.reset_link_printed',
        subject: { kind: 'person', id: 'u3', name: 'Sara Hill' },
        startedCount: 0,
        fromCommandLine: true,
      };
      render(<AuditLog firstPage={{ items: [printed, cleanedUp], nextCursor: null }} />);

      expect(rows()[0]).toContain('System · via the command line');
      expect(rows()[1]).not.toContain('via the command line');

      await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);

      expect(fact('Who')).toBe('System· via the command line');
      expect(within(panel()).getByText("the server's command line")).toBeTruthy();
      expect(
        within(panel()).queryByText('Done by PaperStack itself, not from a browser.'),
      ).toBeNull();
      const classes = [...panel().querySelectorAll('[class]')].map((element) =>
        element.getAttribute('class'),
      );
      expect(classes.join(' ')).not.toMatch(/\b(?:bg|text|border)-(?:white|black|gray|slate)\b/u);
      delete document.documentElement.dataset.theme;
    },
  );

  it('takes the entry out of the address when the panel closes', async () => {
    render(<AuditLog firstPage={{ items: [renamed], nextCursor: null }} />);
    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);

    await userEvent.click(within(panel()).getByRole('button', { name: 'Close details' }));

    expect(window.location.search).toBe('');
  });

  it('opens the entry its address links to at once, though it isn’t in the list', () => {
    window.history.replaceState(null, '', `/settings/audit-log?entry=${roleChanged.id}`);
    render(<AuditLog firstPage={{ items: [renamed], nextCursor: null }} linked={roleChanged} />);

    expect(panel().getAttribute('aria-label')).toBe('Audit entry: Changed a role');
    expect(fact('Role')).toBe('ViewerAdmin');
    expect(window.location.search).toBe(`?entry=${roleChanged.id}`);
  });

  it('says so, and leaves the address, when the linked entry can’t be found', () => {
    window.history.replaceState(null, '', `/settings/audit-log?entry=${roleChanged.id}`);
    render(<AuditLog firstPage={{ items: [renamed], nextCursor: null }} linked="unavailable" />);

    expect(screen.getByText('That audit entry can’t be found.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.search).toBe('');
  });
});
