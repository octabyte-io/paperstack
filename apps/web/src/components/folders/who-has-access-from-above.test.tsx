// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WhoHasAccess } from '@/components/folders/who-has-access';
import type { FolderAccess, Manager, NameablePerson } from '@/folder-access';
import { folderTree } from '@/folder-tree';
import type { FolderLevel } from '@/levels';
import type { paths } from '@/lib/api/schema.gen';
import { expectLearnMore } from '@/testing/learn-more';

/**
 * The fake api: who has access to each folder. Changes act like the api: naming someone adds them
 * at the level sent, taking them off the list from folders above (what a folder above gives them
 * stays on their entry); removing them puts them back on that list.
 */
const api = vi.hoisted(() => {
  const access: Partial<Record<string, FolderAccess>> = {};
  return { access };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
}));

/** The api's answer to one request naming or removing someone, or reading access. */
function answerAccess(method: string, folderId: string, userId: string | undefined, body: unknown) {
  const access = api.access[folderId];
  if (!access) return Response.json({ code: 'folder_not_found', detail: 'Gone.' }, { status: 404 });
  if (method === 'PUT' && userId) {
    const { level } = body as { level: FolderLevel };
    const fromAbove = access.fromAbove.find(({ user }) => user.id === userId);
    const seer = access.canBeNamed.find(({ user }) => user.id === userId);
    access.fromAbove = access.fromAbove.filter(({ user }) => user.id !== userId);
    const above = fromAbove && { level: fromAbove.level, folder: fromAbove.folder };
    if (seer) access.people.push({ user: seer.user, level, ...(above && { above }) });
  } else if (method === 'DELETE') {
    const { above, user } = access.people.find((person) => person.user.id === userId) ?? {};
    if (above && user) access.fromAbove.push({ user, ...above });
    access.people = access.people.filter((person) => person.user.id !== userId);
  }
  return Response.json(access);
}

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const { pathname } = new URL(request.url);
        const match = /^\/api\/v1\/folders\/([\w-]+)\/access(?:\/people\/([\w-]+))?$/.exec(
          pathname,
        );
        if (!match?.[1]) return Response.json({ code: 'not_found', detail: '' }, { status: 404 });
        const body: unknown = request.method === 'PUT' ? await request.json() : undefined;
        return answerAccess(request.method, match[1], match[2], body);
      },
    }),
}));

const folder = (id: string, name: string, parentId: string | null, limited: boolean) => ({
  id,
  parentId,
  name,
  limited,
  documentCount: 0,
  level: 'manage' as const,
  createdAt: '2026-10-12T09:00:00.000Z',
  updatedAt: '2026-10-12T09:00:00.000Z',
});

const tree = folderTree([
  folder('hr', 'HR', null, true),
  folder('clients', 'Clients', null, false),
  folder('acme', 'Acme', 'clients', false),
]);

const seer = (id: string, name: string, maxLevel: FolderLevel = 'manage'): NameablePerson => ({
  user: { id, name, deactivated: false },
  maxLevel,
});
const at = (person: NameablePerson, level: FolderLevel) => ({ user: person.user, level });

const sara = seer('sara', 'Sara Hill');
const nadia = seer('nadia', 'Nadia Rahman', 'download');
const ali = seer('ali', 'Ali Khan');
const everyone = [ali, nadia, sara];
const clients = { id: 'clients', name: 'Clients' };

/** The Owner, who may change the Default level. */
const owner: Manager = { userId: 'jane', seesEverything: true };
/** Sara, a Member who manages Clients and Acme. */
const saraManaging: Manager = { userId: 'sara', seesEverything: false };

beforeEach(() => {
  api.access = {
    // HR holds "Signed lease.pdf", limited to Ali.
    hr: {
      limited: true,
      people: [at(ali, 'edit'), at(sara, 'manage')],
      inner: [{ document: { id: 'lease', title: 'Signed lease.pdf' }, people: [at(ali, 'edit')] }],
      canBeNamed: everyone,
      defaultLevel: 'delete',
      fromAbove: [],
    },
    clients: {
      limited: false,
      people: [at(ali, 'view'), at(nadia, 'edit'), at(sara, 'manage')],
      inner: [],
      canBeNamed: everyone,
      defaultLevel: 'delete',
      fromAbove: [],
    },
    // Acme, inside Clients, names Sara too, so Clients only gives Ali and Nadia (a Viewer) their level.
    acme: {
      limited: false,
      people: [{ ...at(sara, 'manage'), above: { level: 'manage', folder: clients } }],
      inner: [],
      canBeNamed: everyone,
      defaultLevel: 'edit',
      fromAbove: [
        { ...at(ali, 'view'), folder: clients },
        { ...at(nadia, 'edit'), folder: clients },
      ],
    },
  };
});

afterEach(() => {
  cleanup();
});

/** Shows the panel on folder `id`, for `me` (the Owner unless given). */
async function openPanel(id: string, me: Manager = owner) {
  const events = userEvent.setup();
  const open = tree.find(id);
  if (!open) throw new Error(`No folder ${id}`);
  render(<WhoHasAccess open={open} me={me} />);
  await events.click(screen.getByRole('button', { name: 'Who has access' }));
  const panel = screen.getByRole('dialog', { name: `Who has access to ${open.folder.name}` });
  await within(panel).findAllByRole('radio');
  return { events, panel };
}

/** The text a person reads in `element`: without what is hidden from them, such as avatars' initials. */
function seen(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent;
}

/** The rows of list `region` ("People with access" or "From folders above"), each as read. */
const rows = (panel: HTMLElement, region: string) =>
  within(within(panel).getByRole('region', { name: region }))
    .getAllByRole('listitem')
    .map(seen);

describe('the panel\'s "Learn more"', () => {
  it('links to "See who has access to a folder" in the User guide', async () => {
    const { panel } = await openPanel('hr');

    expectLearnMore(panel, {
      topic: 'who can see what',
      page: 'user/access.md',
      heading: 'see-who-has-access-to-a-folder',
    });
  });
});

describe('the "Everyone else" line', () => {
  it('says what everyone else gets on an open folder, with a link to Settings for the Owner', async () => {
    const { panel } = await openPanel('clients');

    const line = within(panel).getByText(/^Everyone else:/);
    expect(line.textContent).toBe('Everyone else: Can delete · default level · change in Settings');
    expect(
      within(line).getByRole('link', { name: 'change in Settings' }).getAttribute('href'),
    ).toBe('/settings/organization');
  });

  it('says "set by Admins" to a Member who manages the folder, with no link', async () => {
    const { panel } = await openPanel('acme', saraManaging);

    const line = within(panel).getByText(/^Everyone else:/);
    expect(line.textContent).toBe('Everyone else: Can edit · default level · set by Admins');
    expect(within(line).queryByRole('link')).toBeNull();
  });

  it('is not on a limited folder', async () => {
    const { panel } = await openPanel('hr');

    expect(within(panel).queryByText(/Everyone else/)).toBeNull();
  });
});

describe('"From folders above"', () => {
  it('lists, read-only, the people whose level comes from a folder above, and where from', async () => {
    const { panel } = await openPanel('acme');

    expect(rows(panel, 'From folders above')).toEqual([
      'Ali Khan· Can view · from Clients',
      'Nadia Rahman· Can edit · from Clients· role limits to Can download',
    ]);
    const list = within(panel).getByRole('region', { name: 'From folders above' });
    expect(within(list).queryByRole('button')).toBeNull();
  });

  it('is not shown when no folder above names anyone', async () => {
    const { panel } = await openPanel('clients');

    expect(within(panel).queryByRole('region', { name: 'From folders above' })).toBeNull();
  });

  it('names someone from above here at the level picked, overriding it here', async () => {
    const { events, panel } = await openPanel('acme');
    await events.click(within(panel).getByRole('combobox', { name: 'Add people' }));
    await events.click(screen.getByRole('option', { name: 'Ali Khan' }));
    await events.click(within(panel).getByRole('button', { name: 'Add' }));

    expect(await screen.findByText('Ali Khan can view in Acme now.')).toBeTruthy();
    expect(rows(panel, 'People with access')).toContain('Ali KhanCan view');
    expect(rows(panel, 'From folders above')).toEqual([
      'Nadia Rahman· Can edit · from Clients· role limits to Can download',
    ]);
  });
});

describe('a manager removing themselves', () => {
  it('is not asked first when a folder above still gives them Manage access', async () => {
    const { events, panel } = await openPanel('acme', saraManaging);
    await events.click(
      within(panel).getByRole('button', { name: 'Level of Sara Hill: Can manage access' }),
    );

    await events.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Remove access' }),
    );

    expect(await screen.findByText('Sara Hill is no longer named on Acme.')).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(rows(panel, 'From folders above')).toContain(
      'Sara Hill· Can manage access · from Clients',
    );
  });
});

describe('removing someone from a folder holding limited documents', () => {
  it('names in the confirm step the limited documents they will lose too', async () => {
    const { events, panel } = await openPanel('hr');
    await events.click(within(panel).getByRole('button', { name: 'Level of Ali Khan: Can edit' }));

    await events.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Remove access' }),
    );

    const dialog = await screen.findByRole('alertdialog', { name: 'Remove Ali Khan?' });
    expect(dialog.textContent).toContain('Ali Khan will also lose access to Signed lease.pdf.');
  });
});
