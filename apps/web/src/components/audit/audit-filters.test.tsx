// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditEntry } from '@/audit-entry';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
import { AuditLog } from './audit-log';

/** What the fake api was asked for, and what it answers by path (the list by its `cursor`). */
const api = vi.hoisted(() => ({
  asked: [] as string[],
  answers: new Map<string, unknown>(),
}));

/** The addresses the page went to. */
const pushed = vi.hoisted(() => [] as string[]);

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const url = new URL(request.url);
        api.asked.push(url.pathname + url.search);
        const cursor = url.searchParams.get('cursor');
        const answer = api.answers.get(
          cursor === null ? url.pathname : `${url.pathname}@${cursor}`,
        );
        return Promise.resolve(
          answer === undefined
            ? Response.json({ code: 'not_found' }, { status: 404 })
            : Response.json(answer),
        );
      },
    }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (address: string) => pushed.push(address),
  }),
}));

const cleanedUpId = '0190a1b2-c3d4-7e5f-8a9b-0000000000a1';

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
  userAgent: null,
  browser: null,
  os: null,
  accessToken: null,
  throughPlugin: null,
  fromCommandLine: false,
};

const cleanedUp: AuditEntry = {
  ...renamed,
  id: cleanedUpId,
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
};

/** The `index`th document the clean-up deleted for good. */
const deleted = (index: number): AuditEntry => ({
  ...cleanedUp,
  id: `0190a1b2-c3d4-7e5f-8a9b-00000000010${String(index)}`,
  activity: 'document.deleted_for_good',
  subject: { kind: 'document', id: `d${String(index)}`, name: `Old scan ${String(index)}.pdf` },
  causedBy: cleanedUpId,
  startedCount: 0,
});

const list = '/api/v1/audit-entries';

/** The rows of the audit log as shown, each as its text. */
const rows = () =>
  within(screen.getByRole('table', { name: 'Audit log' }))
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.textContent);

const panel = () => screen.getByRole('dialog', { name: /^Audit entry/ });

/** The chips of the filter bar, as their words. */
const chips = () =>
  within(screen.getByRole('list', { name: 'Filtered by' }))
    .getAllByRole('listitem')
    .map((chip) => chip.textContent);

beforeEach(() => {
  fakeScreenWidth(false);
  api.asked.length = 0;
  api.answers.clear();
  pushed.length = 0;
  window.history.replaceState(null, '', '/settings/audit-log');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the audit log’s filter bar', () => {
  it('lists Me, System, Not signed in and everyone in the Person menu, and shows one person’s entries', async () => {
    api.answers.set('/api/v1/users', {
      items: [
        { id: 'u3', name: 'Sara Hill', email: 'sara@acme.com', deactivated: false },
        { id: 'u4', name: 'Tom Old', email: 'tom@acme.com', deactivated: true },
      ],
      nextCursor: null,
    });
    render(<AuditLog firstPage={{ items: [renamed], nextCursor: null }} />);

    await userEvent.click(screen.getByRole('button', { name: 'Person' }));
    const people = await screen.findByRole('listbox', { name: 'People' });
    await within(people).findByText('Sara Hill');

    expect(
      within(people)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Me', 'System', 'Not signed in', 'SHSara Hill', 'TOTom Old· Deactivated']);
    expect(api.asked).toContain('/api/v1/users?deactivated=include');

    await userEvent.click(within(people).getByText('Sara Hill'));

    expect(pushed).toEqual(['/settings/audit-log?doer=u3']);
    expect(chips()).toEqual(['Person: Sara Hill', 'Clear filters']);
  });

  it('sends every activity of an area ticked in the Activity menu', async () => {
    render(<AuditLog firstPage={{ items: [renamed], nextCursor: null }} />);

    await userEvent.click(screen.getByRole('button', { name: 'Activity' }));
    await userEvent.click(
      within(screen.getByRole('listbox', { name: 'Activities' })).getByText('Folders'),
    );

    expect(pushed).toEqual([
      '/settings/audit-log?activity=folder.created&activity=folder.renamed&activity=folder.moved&activity=folder.deleted' +
        '&activity=folder.limited&activity=folder.opened&activity=folder.person_added&activity=folder.person_removed&activity=folder.level_changed',
    ]);
    expect(chips()).toEqual(['Activity: Folders (all)', 'Clear filters']);

    await userEvent.click(screen.getByText('Renamed a folder'));

    expect(pushed.at(-1)).toBe(
      '/settings/audit-log?activity=folder.created&activity=folder.moved&activity=folder.deleted' +
        '&activity=folder.limited&activity=folder.opened&activity=folder.person_added&activity=folder.person_removed&activity=folder.level_changed',
    );
  });

  it('opens its drop-downs as bottom sheets on phones', async () => {
    fakeScreenWidth(true);
    render(<AuditLog firstPage={{ items: [renamed], nextCursor: null }} />);

    await userEvent.click(screen.getByRole('button', { name: 'Activity' }));
    const sheet = screen.getByRole('dialog', { name: 'Activity' });

    expect(sheet.className).toContain('bottom-0');
    expect(within(sheet).getByRole('listbox', { name: 'Activities' })).toBeTruthy();
  });

  it('keeps Last 7 days from the viewer’s own day six days ago', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 18, 9, 30) });
    render(<AuditLog firstPage={{ items: [renamed], nextCursor: null }} />);

    await userEvent.click(screen.getByRole('button', { name: 'Dates' }));
    await userEvent.click(screen.getByText('Last 7 days'));

    expect(pushed).toEqual(['/settings/audit-log?from=2026-10-12']);
    expect(chips()).toEqual(['Dates: Last 7 days', 'Clear filters']);
  });

  it('sets From and To days on the calendar, keeping the other filters', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 18, 9, 30) });
    render(
      <AuditLog
        filter={{ doer: 'me', activities: [], to: '2026-10-10' }}
        firstPage={{ items: [renamed], nextCursor: null }}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'To 10 Oct' }));
    await userEvent.click(screen.getByText('From a day'));
    await userEvent.click(screen.getByRole('button', { name: 'Saturday, October 3, 2026' }));

    expect(pushed).toEqual(['/settings/audit-log?doer=me&from=2026-10-03&to=2026-10-10']);
    expect(chips()).toContain('Dates: 3 Oct – 10 Oct');
  });

  it('shows each chosen filter as a chip, and its × takes just that one out', async () => {
    render(
      <AuditLog
        filter={{ doer: 'me', activities: ['tag.created'], causedBy: cleanedUpId }}
        firstPage={{ items: [deleted(1)], nextCursor: null }}
        starter={cleanedUp}
      />,
    );

    expect(chips()).toEqual([
      'Person: Me',
      'Activity: Made a tag',
      'Part of: System cleaned up the trash',
      'Clear filters',
    ]);

    await userEvent.click(
      screen.getByRole('button', {
        name: 'Remove Part of: System cleaned up the trash from the filter',
      }),
    );

    expect(pushed).toEqual(['/settings/audit-log?doer=me&activity=tag.created']);
  });

  it('keeps an open entry’s details open in the address when a filter changes', async () => {
    render(<AuditLog firstPage={{ items: [renamed], nextCursor: null }} />);
    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);

    await userEvent.click(screen.getByRole('button', { name: 'Activity' }));
    await userEvent.click(screen.getByText('Made a tag'));

    expect(pushed).toEqual([`/settings/audit-log?activity=tag.created&entry=${renamed.id}`]);
  });

  it('says no entries match, with a way to clear the filters', async () => {
    render(
      <AuditLog
        filter={{ doer: 'system', activities: [] }}
        firstPage={{ items: [], nextCursor: null }}
      />,
    );

    expect(screen.getByText('No entries match these filters')).toBeTruthy();
    expect(screen.queryByText('Nothing in the audit log yet')).toBeNull();

    // The chips' "Clear filters" comes first; the note's is the last.
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Clear filters' }).at(-1) as HTMLElement,
    );

    expect(pushed).toEqual(['/settings/audit-log']);
  });
});

describe('a fold of the entries one entry started', () => {
  it('opens right under its row, 50 at a time, with "Show more (N left)"', async () => {
    api.answers.set(list, { items: [deleted(1), deleted(2)], nextCursor: 'fold-2' });
    api.answers.set(`${list}@fold-2`, {
      items: [deleted(3), deleted(4), deleted(5)],
      nextCursor: null,
    });
    render(<AuditLog firstPage={{ items: [cleanedUp, renamed], nextCursor: null }} />);

    await userEvent.click(screen.getByRole('button', { name: '5 entries' }));
    await screen.findByText('Old scan 1.pdf', { selector: '[role=cell]' });

    expect(api.asked).toEqual([`${list}?causedBy=${cleanedUpId}&limit=50`]);
    expect(rows().map((row) => /Old scan \d|Cleaned up|Edited/.exec(row)?.[0])).toEqual([
      'Cleaned up',
      'Old scan 1',
      'Old scan 2',
      'Edited',
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Show more (3 left)' }));
    await screen.findByText('Old scan 5.pdf', { selector: '[role=cell]' });

    expect(api.asked.at(-1)).toBe(`${list}?causedBy=${cleanedUpId}&limit=50&cursor=fold-2`);
    expect(screen.queryByRole('button', { name: /Show more/ })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: '5 entries' }));

    expect(screen.queryByText('Old scan 1.pdf', { selector: '[role=cell]' })).toBeNull();
  });
});

describe('the jump buttons of the details panel', () => {
  it('sets the Person or subject filter, and closes the panel', async () => {
    render(<AuditLog firstPage={{ items: [renamed], nextCursor: null }} />);

    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);
    await userEvent.click(
      within(panel()).getByRole('button', { name: 'Everything by this person' }),
    );

    expect(pushed).toEqual(['/settings/audit-log?doer=u2']);
    expect(chips()).toEqual(['Person: Daniel Reyes', 'Clear filters']);

    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);
    await userEvent.click(
      within(panel()).getByRole('button', { name: 'Everything about this document' }),
    );

    expect(pushed.at(-1)).toBe('/settings/audit-log?subject=d1');
    expect(chips()).toEqual(['Document: Lease 2026 – Pier 4.pdf', 'Clear filters']);
  });

  it('shows everything done with the access token an entry was made through, as a chip that clears', async () => {
    const tokenId = '0190a1b2-c3d4-7e5f-8a9b-0000000000f1';
    const throughToken: AuditEntry = {
      ...renamed,
      accessToken: { id: tokenId, name: 'Backup script', hint: 'a1b2' },
    };
    render(<AuditLog firstPage={{ items: [throughToken], nextCursor: null }} />);

    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);
    await userEvent.click(
      within(panel()).getByRole('button', { name: 'Show everything done with this token' }),
    );

    expect(pushed).toEqual([`/settings/audit-log?accessToken=${tokenId}`]);
    expect(chips()).toEqual(['Token: Backup script (pst_…a1b2)', 'Clear filters']);

    await userEvent.click(
      screen.getByRole('button', {
        name: 'Remove Token: Backup script (pst_…a1b2) from the filter',
      }),
    );

    expect(pushed.at(-1)).toBe('/settings/audit-log');
  });

  it('offers no token jump for an entry made in a browser', async () => {
    render(<AuditLog firstPage={{ items: [renamed], nextCursor: null }} />);

    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);

    expect(
      within(panel()).queryByRole('button', { name: 'Show everything done with this token' }),
    ).toBeNull();
  });

  it('shows the entries a starting entry started as a causedBy chip', async () => {
    render(<AuditLog firstPage={{ items: [cleanedUp], nextCursor: null }} />);

    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);
    await userEvent.click(
      within(panel()).getByRole('button', { name: 'Show the 5 entries this started' }),
    );

    expect(pushed).toEqual([`/settings/audit-log?causedBy=${cleanedUpId}`]);
    expect(chips()).toEqual(['Part of: System cleaned up the trash', 'Clear filters']);
  });

  it('links a started entry to the one that started it, which opens in the panel', async () => {
    api.answers.set(`${list}/${cleanedUpId}`, cleanedUp);
    render(<AuditLog firstPage={{ items: [deleted(1)], nextCursor: null }} />);

    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);
    const link = await within(panel()).findByRole('link', { name: 'System cleaned up the trash' });

    expect(link.parentElement?.textContent).toBe('Part of: System cleaned up the trash');
    expect(link.getAttribute('href')).toBe(`/settings/audit-log?entry=${cleanedUpId}`);

    await userEvent.click(link);

    expect(panel().getAttribute('aria-label')).toBe('Audit entry: Cleaned up the trash');
    expect(window.location.search).toBe(`?entry=${cleanedUpId}`);
  });
});

describe('a plugin’s work', () => {
  const tagged: AuditEntry = {
    ...renamed,
    id: '0190a1b2-c3d4-7e5f-8a9b-0000000000c1',
    activity: 'document.tag_added',
    doer: {
      kind: 'plugin',
      userId: null,
      name: 'Auto-tag by file type',
      email: null,
      pluginName: 'auto-tag',
      pluginVersion: '1.2.0',
    },
    subject: { kind: 'document', id: 'd9', name: 'Invoice.pdf' },
    details: {},
    ip: null,
    userAgent: null,
  };
  const byOldPlugin: AuditEntry = {
    ...tagged,
    id: '0190a1b2-c3d4-7e5f-8a9b-0000000000c2',
    doer: {
      ...tagged.doer,
      name: 'Old cleaner',
      pluginName: 'old-cleaner',
      pluginVersion: '0.1.0',
    },
  };
  const sara = { id: 'u1', name: 'Sara Hill', deactivated: false };
  const at = '2026-10-01T09:00:00.000Z';
  /** The plugins list, with `auto-tag` installed in the organization or not. */
  const plugins = (installed: boolean) => ({
    paperstackVersion: '0.9.0',
    unreadable: [],
    plugins: [
      {
        name: 'auto-tag',
        displayName: 'Auto-tag by file type',
        description: 'Tags each upload by its kind of file.',
        version: '1.2.0',
        paperstack: '>=0.9.0',
        scopes: ['documents:read', 'tags:write'],
        events: ['document.uploaded'],
        state: installed ? 'enabled' : 'available',
        installed: installed
          ? {
              version: '1.2.0',
              enabled: true,
              installedAt: at,
              installedBy: sara,
              switchedAt: at,
              switchedBy: sara,
              approvedScopes: ['documents:read', 'tags:write'],
              approvedAt: at,
              approvedBy: sara,
              missingSettings: [],
            }
          : null,
        problems: [],
      },
      {
        name: 'hello',
        displayName: 'Hello',
        description: 'Says hello.',
        version: '1.0.0',
        paperstack: '>=0.2.0',
        scopes: [],
        events: [],
        state: 'available',
        installed: null,
        problems: [],
      },
    ],
  });

  it('shows the plugin’s display name with a Plugin badge, and “(plugin)” in its sentence', () => {
    render(<AuditLog firstPage={{ items: [tagged], nextCursor: null }} />);

    expect(screen.getAllByRole('cell')[1]?.textContent).toBe('Auto-tag by file typePlugin');
    expect(rows()[0]).toContain('Auto-tag by file type (plugin) added a tag to a document');
    expect(rows()[0]).not.toContain(' for ');
  });

  it('names the plugin and its version in the details, with no connection lines, linking it while installed', async () => {
    api.answers.set('/api/v1/plugins', plugins(true));
    render(<AuditLog firstPage={{ items: [tagged], nextCursor: null }} />);

    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);

    const plugin = await within(panel()).findByRole('link', { name: 'auto-tag' });
    expect(plugin.getAttribute('href')).toBe('/settings/plugins');
    expect(plugin.closest('p')?.textContent).toBe('Plugin auto-tag · version 1.2.0');
    expect(
      within(panel()).getByText('Who', { selector: 'dt' }).nextElementSibling?.textContent,
    ).toBe('Auto-tag by file typePlugin');
    expect(within(panel()).queryByText('IP address')).toBeNull();
    expect(within(panel()).queryByText('Browser')).toBeNull();
    expect(within(panel()).queryByText(/via token|not from a browser/)).toBeNull();
  });

  it('names an uninstalled plugin in the details without a link', async () => {
    api.answers.set('/api/v1/plugins', plugins(false));
    render(<AuditLog firstPage={{ items: [tagged], nextCursor: null }} />);

    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);
    await waitFor(() => {
      expect(api.asked).toContain('/api/v1/plugins');
    });

    expect(within(panel()).getByText(/^Plugin/, { selector: 'p' }).textContent).toBe(
      'Plugin auto-tag · version 1.2.0',
    );
    expect(within(panel()).queryByRole('link', { name: 'auto-tag' })).toBeNull();
  });

  it('lists installed plugins and those named by loaded entries in a Plugins group, and shows one plugin’s work', async () => {
    api.answers.set('/api/v1/users', { items: [], nextCursor: null });
    api.answers.set('/api/v1/plugins', plugins(true));
    render(<AuditLog firstPage={{ items: [byOldPlugin], nextCursor: null }} />);

    await userEvent.click(screen.getByRole('button', { name: 'Person' }));
    const group = await screen.findByRole('listbox', { name: 'Plugins' });
    await within(group).findByText('Auto-tag by file type');

    expect(
      within(group)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Auto-tag by file type', 'Old cleaner']);

    await userEvent.click(within(group).getByText('Auto-tag by file type'));

    expect(pushed).toEqual(['/settings/audit-log?doer=plugin%3Aauto-tag']);
    expect(chips()).toEqual(['Done by plugin: Auto-tag by file type', 'Clear filters']);
  });

  it('jumps to everything the plugin did from its details', async () => {
    render(<AuditLog firstPage={{ items: [tagged], nextCursor: null }} />);

    await userEvent.click(screen.getAllByRole('row')[1] as HTMLElement);
    await userEvent.click(
      within(panel()).getByRole('button', { name: 'Everything by this plugin' }),
    );

    expect(pushed).toEqual(['/settings/audit-log?doer=plugin%3Aauto-tag']);
    expect(chips()).toEqual(['Done by plugin: Auto-tag by file type', 'Clear filters']);
  });
});
