// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WhoHasAccess } from '@/components/folders/who-has-access';
import type { FolderAccess, FolderPerson, Manager, NameablePerson } from '@/folder-access';
import { folderTree } from '@/folder-tree';
import type { FolderLevel } from '@/levels';
import type { paths } from '@/lib/api/schema.gen';

/**
 * The fake api: who has access to each folder, and every request it got. Changes act like the api:
 * naming someone adds them at the level sent (or changes their level), removing someone also takes
 * them off every folder inside.
 */
const api = vi.hoisted(() => {
  const access: Partial<Record<string, FolderAccess>> = {};
  return {
    access,
    asked: [] as string[],
    sent: [] as unknown[],
    refreshed: 0,
    refuse: undefined as { status: number; body: unknown } | undefined,
  };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: () => {
      api.refreshed += 1;
    },
    push: () => undefined,
    replace: () => undefined,
  }),
}));

/** The api's answer to one request about folder access. */
function answerAccess(method: string, folderId: string, userId: string | undefined, body: unknown) {
  const access = api.access[folderId];
  if (!access) return Response.json({ code: 'folder_not_found', detail: 'Gone.' }, { status: 404 });
  if (method === 'PUT' && userId === undefined) {
    access.limited = (body as { limited: boolean }).limited;
  } else if (method === 'PUT' && userId) {
    const { level } = body as { level: FolderLevel };
    const named = access.people.find(({ user }) => user.id === userId);
    const seer = access.canBeNamed.find(({ user }) => user.id === userId);
    if (named) named.level = level;
    else if (seer) access.people.push({ user: seer.user, level });
  } else if (method === 'DELETE') {
    const off = (people: FolderAccess['people']) => people.filter(({ user }) => user.id !== userId);
    access.people = off(access.people);
    access.inner = access.inner.map((inner) => ({ ...inner, people: off(inner.people) }));
  }
  return Response.json(access);
}

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const { pathname } = new URL(request.url);
        api.asked.push(`${request.method} ${pathname}`);
        if (request.method !== 'GET' && api.refuse) {
          const { status, body } = api.refuse;
          return Response.json(body, { status });
        }
        const match =
          /^\/api\/v1\/folders\/([\w-]+)\/access(?:\/limited|\/people\/([\w-]+))?$/.exec(pathname);
        if (!match?.[1]) return Response.json({ code: 'not_found', detail: '' }, { status: 404 });
        const body: unknown = request.method === 'PUT' ? await request.json() : undefined;
        if (body !== undefined) api.sent.push(body);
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
  folder('payroll', 'Payroll', 'hr', true),
  folder('letters', 'Letters', 'payroll', false),
  folder('clients', 'Clients', null, false),
]);

const seer = (
  id: string,
  name: string,
  maxLevel: FolderLevel = 'manage',
  deactivated = false,
): NameablePerson => ({ user: { id, name, deactivated }, maxLevel });

const at = (person: NameablePerson, level: FolderLevel): FolderPerson => ({
  user: person.user,
  level,
});

const sara = seer('sara', 'Sara Hill');
const nadia = seer('nadia', 'Nadia Rahman', 'download');
const tom = seer('tom', 'Tom Lee');
const omar = seer('omar', 'Omar Old', 'manage', true);
const ali = seer('ali', 'Ali Khan');
const ben = seer('ben', 'Ben Gone', 'manage', true);
const everyone = [ali, ben, nadia, omar, sara, tom];

/** Access where everyone can be named and no folder above names anyone; the Default level is Can delete. */
const noneAbove = () => ({
  defaultLevel: 'delete' as const,
  fromAbove: [],
  canBeNamed: everyone,
});

/** The Owner, who never gets asked before a change. */
const owner: Manager = { userId: 'jane', seesEverything: true };
/** Sara, a Member who manages HR and Clients. */
const saraManaging: Manager = { userId: 'sara', seesEverything: false };

beforeEach(() => {
  api.access = {
    hr: {
      limited: true,
      people: [at(nadia, 'edit'), at(omar, 'delete'), at(sara, 'manage'), at(tom, 'delete')],
      inner: [{ folder: { id: 'payroll', name: 'Payroll' }, people: [at(nadia, 'delete')] }],
      ...noneAbove(),
    },
    payroll: { ...noneAbove(), limited: true, people: [at(nadia, 'delete')], inner: [] },
    letters: { ...noneAbove(), limited: false, people: [], inner: [], canBeNamed: [nadia] },
    clients: {
      limited: false,
      people: [at(sara, 'manage')],
      inner: [{ folder: { id: 'board', name: 'Board' }, people: [at(tom, 'delete')] }],
      ...noneAbove(),
    },
  };
  api.asked = [];
  api.sent = [];
  api.refreshed = 0;
  api.refuse = undefined;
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

const choices = (panel: HTMLElement) =>
  within(panel)
    .getAllByRole('radio')
    .map((radio) => {
      const label = radio.closest('label')?.textContent ?? '';
      return `${(radio as HTMLInputElement).checked ? '(x)' : '( )'} ${label}`;
    });

/** The rows of the people list, each as read: name, notes and level. */
const listed = (panel: HTMLElement) =>
  within(within(panel).getByRole('region', { name: 'People with access' }))
    .getAllByRole('listitem')
    .map(seen);

/** The people the add line offers once focused (and `typed`, when given). */
async function offered(events: ReturnType<typeof userEvent.setup>, panel: HTMLElement, typed = '') {
  const box = within(panel).getByRole('combobox', { name: 'Add people' });
  await events.click(box);
  if (typed) await events.type(box, typed);
  return within(screen.getByRole('listbox', { name: 'People to add' }))
    .queryAllByRole('option')
    .map(seen);
}

/** Opens the level menu of `name`'s row, or the add line's ("Level to give"), now at `level`. */
async function levelMenu(
  events: ReturnType<typeof userEvent.setup>,
  panel: HTMLElement,
  name: string,
  level: string,
) {
  const label = name === 'Level to give' ? name : `Level of ${name}`;
  await events.click(within(panel).getByRole('button', { name: `${label}: ${level}` }));
  return screen.findByRole('menu');
}

/** Each level of an open level menu, as "Can view" or "(greyed) Can upload". */
const levelsIn = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitemradio')
    .map((item) => {
      const label = item.querySelector('.font-medium')?.textContent ?? '';
      return item.getAttribute('aria-disabled') === 'true' ? `(greyed) ${label}` : label;
    });

describe('the "Who has access" panel', () => {
  it('opens from the right as the floating panel, near-full-screen on phones', async () => {
    const { panel } = await openPanel('hr');

    expect(panel.className).toContain('inset-x-2');
    expect(panel.className).toContain('bottom-2');
    expect(panel.className).toContain('md:right-3');
    expect(panel.className).toContain('glass');
  });

  describe('"Who can see it"', () => {
    it('offers "Everyone in the organization" or "Only people with access" at the top', async () => {
      const { panel } = await openPanel('hr');

      expect(choices(panel)).toEqual([
        '( ) Everyone in the organization',
        '(x) Only people with access',
      ]);
    });

    it('reads "Everyone who can see HR" in a folder inside HR', async () => {
      const { panel } = await openPanel('letters');

      expect(choices(panel)).toEqual([
        '(x) Everyone who can see Payroll',
        '( ) Only people with access',
      ]);
    });

    it('limits a folder at once, with Undo opening it again, and refreshes the tree', async () => {
      const { events, panel } = await openPanel('letters');

      await events.click(within(panel).getByRole('radio', { name: 'Only people with access' }));

      expect(await screen.findByText('Only people with access can see Letters now.')).toBeTruthy();
      expect(api.asked).toContain('PUT /api/v1/folders/letters/access/limited');
      expect(api.access.letters?.limited).toBe(true);
      expect(api.refreshed).toBe(1);

      await events.click(screen.getByRole('button', { name: 'Undo' }));

      await vi.waitFor(() => {
        expect(api.access.letters?.limited).toBe(false);
      });
      expect(choices(panel)[0]).toBe('(x) Everyone who can see Payroll');
      expect(api.refreshed).toBe(2);
    });
  });

  describe('the people named', () => {
    it('lists each with their level, the Owner and Admins summed up as every level, always', async () => {
      const { panel } = await openPanel('hr');

      expect(listed(panel)).toEqual([
        'Nadia Rahman· role limits to Can downloadCan edit',
        'Omar Old· DeactivatedCan delete',
        'Sara HillCan manage access',
        'Tom LeeCan delete',
        'Owner and AdminsEvery level, always',
      ]);
    });

    it('lists the people named on an open folder too, with the same add line', async () => {
      const { panel } = await openPanel('clients');

      expect(listed(panel)).toEqual([
        'Sara HillCan manage access',
        'Owner and AdminsEvery level, always',
      ]);
      expect(within(panel).getByRole('combobox', { name: 'Add people' })).toBeTruthy();
    });

    it('marks the manager’s own row "· you"', async () => {
      const { panel } = await openPanel('hr', saraManaging);

      expect(listed(panel)).toContain('Sara Hill· youCan manage access');
    });

    it('offers a Member every level, then Remove access', async () => {
      const { events, panel } = await openPanel('hr');

      const menu = await levelMenu(events, panel, 'Tom Lee', 'Can delete');

      expect(levelsIn(menu)).toEqual([
        'Can view',
        'Can download',
        'Can upload',
        'Can edit',
        'Can delete',
        'Can manage access',
      ]);
      expect(menu.textContent).toContain('Also choose who has access and at which level.');
      expect(within(menu).getByRole('menuitem', { name: 'Remove access' })).toBeTruthy();
    });

    it('greys out for a Viewer the levels past Can download, saying why', async () => {
      const { events, panel } = await openPanel('hr');

      const menu = await levelMenu(events, panel, 'Nadia Rahman', 'Can edit');

      expect(levelsIn(menu)).toEqual([
        'Can view',
        'Can download',
        '(greyed) Can upload',
        '(greyed) Can edit',
        '(greyed) Can delete',
        '(greyed) Can manage access',
      ]);
      expect(menu.textContent).toContain("A Viewer can't go past Can download.");
    });

    it('changes a level at once, and Undo puts it back', async () => {
      const { events, panel } = await openPanel('hr');
      const menu = await levelMenu(events, panel, 'Tom Lee', 'Can delete');

      await events.click(within(menu).getByRole('menuitemradio', { name: /^Can edit/ }));

      expect(await screen.findByText('Tom Lee can edit in HR now.')).toBeTruthy();
      expect(listed(panel)).toContain('Tom LeeCan edit');
      expect(api.sent).toEqual([{ level: 'edit' }]);

      await events.click(screen.getByRole('button', { name: 'Undo' }));

      await vi.waitFor(() => {
        expect(listed(panel)).toContain('Tom LeeCan delete');
      });
      expect(api.sent).toEqual([{ level: 'edit' }, { level: 'delete' }]);
    });

    it('removes someone at once when nothing inside names them, and Undo names them again at their level', async () => {
      const { events, panel } = await openPanel('hr');
      const menu = await levelMenu(events, panel, 'Sara Hill', 'Can manage access');

      await events.click(within(menu).getByRole('menuitem', { name: 'Remove access' }));

      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(await screen.findByText("Sara Hill can't see HR any more.")).toBeTruthy();
      expect(listed(panel)).not.toContain('Sara HillCan manage access');

      await events.click(screen.getByRole('button', { name: 'Undo' }));

      await vi.waitFor(() => {
        expect(listed(panel)).toContain('Sara HillCan manage access');
      });
      expect(api.asked.filter((asked) => asked.endsWith('/people/sara'))).toEqual([
        'DELETE /api/v1/folders/hr/access/people/sara',
        'PUT /api/v1/folders/hr/access/people/sara',
      ]);
    });

    it('says only that someone is no longer named when removed from an open folder', async () => {
      const { events, panel } = await openPanel('clients');
      const menu = await levelMenu(events, panel, 'Sara Hill', 'Can manage access');

      await events.click(within(menu).getByRole('menuitem', { name: 'Remove access' }));

      expect(await screen.findByText('Sara Hill is no longer named on Clients.')).toBeTruthy();
    });

    it('asks first when the person also loses access inside, worded from the folders inside', async () => {
      const { events, panel } = await openPanel('hr');

      let menu = await levelMenu(events, panel, 'Nadia Rahman', 'Can edit');
      await events.click(within(menu).getByRole('menuitem', { name: 'Remove access' }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Remove Nadia Rahman?' });

      expect(dialog.textContent).toContain('Nadia Rahman will also lose access to Payroll.');
      await events.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(api.asked.filter((asked) => asked.startsWith('DELETE'))).toEqual([]);

      menu = await levelMenu(events, panel, 'Nadia Rahman', 'Can edit');
      await events.click(within(menu).getByRole('menuitem', { name: 'Remove access' }));
      await events.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }),
      );

      expect(await screen.findByText("Nadia Rahman can't see HR any more.")).toBeTruthy();
      expect(api.asked).toContain('DELETE /api/v1/folders/hr/access/people/nadia');
    });

    it('asks first when limiting takes inner people away', async () => {
      const { events, panel } = await openPanel('clients');

      await events.click(within(panel).getByRole('radio', { name: 'Only people with access' }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Limit Clients?' });

      expect(dialog.textContent).toBe(
        'Limit Clients?Tom Lee will also lose access to Board.CancelLimit',
      );
      await events.click(within(dialog).getByRole('button', { name: 'Limit' }));
      await vi.waitFor(() => {
        expect(api.access.clients?.limited).toBe(true);
      });
    });
  });

  describe('the add line', () => {
    it('offers who can see the folder above, active and not named yet', async () => {
      const { events, panel } = await openPanel('hr');

      expect(await offered(events, panel)).toEqual(['Ali Khan']);
    });

    it('narrows to what is typed', async () => {
      api.access.hr = { ...noneAbove(), limited: true, people: [], inner: [] };
      const { events, panel } = await openPanel('hr');

      expect(await offered(events, panel, 'AN')).toEqual(['Ali Khan', 'Nadia Rahman']);
    });

    it('adds the person picked at Can view to start with, and Undo takes them off again', async () => {
      const { events, panel } = await openPanel('hr');
      await offered(events, panel);
      await events.click(screen.getByRole('option', { name: 'Ali Khan' }));

      expect(api.asked.filter((asked) => asked.startsWith('PUT'))).toEqual([]);
      await events.click(within(panel).getByRole('button', { name: 'Add' }));

      expect(await screen.findByText('Ali Khan can view in HR now.')).toBeTruthy();
      expect(api.sent).toEqual([{ level: 'view' }]);
      expect(listed(panel)).toContain('Ali KhanCan view');

      await events.click(screen.getByRole('button', { name: 'Undo' }));

      await vi.waitFor(() => {
        expect(api.asked).toContain('DELETE /api/v1/folders/hr/access/people/ali');
      });
      expect(listed(panel)).not.toContain('Ali KhanCan view');
    });

    it('adds at the level chosen, picked with ↑ ↓ and Enter', async () => {
      const { events, panel } = await openPanel('hr');
      await offered(events, panel);
      await events.keyboard('{ArrowDown}{ArrowUp}{Enter}');
      const menu = await levelMenu(events, panel, 'Level to give', 'Can view');
      await events.click(within(menu).getByRole('menuitemradio', { name: /^Can edit/ }));

      await events.click(within(panel).getByRole('button', { name: 'Add' }));

      expect(await screen.findByText('Ali Khan can edit in HR now.')).toBeTruthy();
      expect(api.sent).toEqual([{ level: 'edit' }]);
    });

    it.each([
      [
        'cannot_see_parent',
        "This person can't see the folder this one sits in, so they can't be added here.",
      ],
      ['user_deactivated', "Ali Khan is deactivated and can't be added."],
      ['level_too_low', "Your level in this folder doesn't allow this."],
    ])(
      'says why when a change is refused (%s), and keeps the list as it was',
      async (code, detail) => {
        api.refuse = { status: code === 'level_too_low' ? 403 : 409, body: { code, detail } };
        const { events, panel } = await openPanel('hr');
        await offered(events, panel);
        await events.click(screen.getByRole('option', { name: 'Ali Khan' }));

        await events.click(within(panel).getByRole('button', { name: 'Add' }));

        expect((await screen.findByRole('alert')).textContent).toContain(detail);
        expect(listed(panel)).not.toContain('Ali KhanCan view');
      },
    );
  });

  describe('taking your own Manage access away', () => {
    const stopText =
      'You will no longer be able to manage this folder. Only someone who manages it, the Owner or an Admin can give it back.';

    it('asks first when the manager lowers themselves, then saves with no Undo and refreshes the page', async () => {
      const { events, panel } = await openPanel('hr', saraManaging);
      let menu = await levelMenu(events, panel, 'Sara Hill', 'Can manage access');
      await events.click(within(menu).getByRole('menuitemradio', { name: /^Can edit/ }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Stop managing “HR”?' });

      expect(dialog.textContent).toContain(stopText);
      await events.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(api.sent).toEqual([]);

      menu = await levelMenu(events, panel, 'Sara Hill', 'Can manage access');
      await events.click(within(menu).getByRole('menuitemradio', { name: /^Can edit/ }));
      await events.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', {
          name: 'Yes, change my level',
        }),
      );

      expect(await screen.findByText('Sara Hill can edit in HR now.')).toBeTruthy();
      expect(api.sent).toEqual([{ level: 'edit' }]);
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
      expect(api.refreshed).toBe(1);
    });

    it('asks first when the manager removes themselves', async () => {
      const { events, panel } = await openPanel('hr', saraManaging);
      const menu = await levelMenu(events, panel, 'Sara Hill', 'Can manage access');

      await events.click(within(menu).getByRole('menuitem', { name: 'Remove access' }));

      const dialog = await screen.findByRole('alertdialog', { name: 'Stop managing “HR”?' });
      expect(within(dialog).getByRole('button', { name: 'Yes, remove me' })).toBeTruthy();
    });

    it('asks first when the manager limits the folder without being named on it', async () => {
      api.access.clients = { ...(api.access.clients as FolderAccess), people: [], inner: [] };
      const { events, panel } = await openPanel('clients', saraManaging);

      await events.click(within(panel).getByRole('radio', { name: 'Only people with access' }));

      const dialog = await screen.findByRole('alertdialog', { name: 'Stop managing “Clients”?' });
      expect(dialog.textContent).toContain(stopText);
      expect(within(dialog).getByRole('button', { name: 'Yes, limit it' })).toBeTruthy();
    });

    it('never asks the Owner or an Admin', async () => {
      const { events, panel } = await openPanel('hr', { userId: 'sara', seesEverything: true });
      const menu = await levelMenu(events, panel, 'Sara Hill', 'Can manage access');

      await events.click(within(menu).getByRole('menuitemradio', { name: /^Can edit/ }));

      expect(await screen.findByText('Sara Hill can edit in HR now.')).toBeTruthy();
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
  });

  describe('the access strip', () => {
    /** Shows HR's title row and strip as the page does, starting from what the page read. */
    function showStrip(id = 'hr') {
      const open = tree.find(id);
      if (!open) throw new Error(`No folder ${id}`);
      render(
        <WhoHasAccess open={open} me={owner} first={structuredClone(api.access[id])}>
          {({ button, strip }) => (
            <>
              {button}
              {strip}
            </>
          )}
        </WhoHasAccess>,
      );
      return {
        events: userEvent.setup(),
        strip: () => document.querySelector('[data-access-strip]'),
      };
    }

    it('opens the panel from Change', async () => {
      const { events, strip } = showStrip();

      expect(seen(strip() ?? document.body)).toContain(
        'Only 3 people can see HR, plus the Owner and Admins',
      );
      await events.click(screen.getByRole('button', { name: 'Change' }));

      const panel = screen.getByRole('dialog', { name: 'Who has access to HR' });
      expect(await within(panel).findByRole('combobox', { name: 'Add people' })).toBeTruthy();
    });

    it('follows each change made in the panel, and goes when the folder opens again', async () => {
      const { events, strip } = showStrip();
      await events.click(screen.getByRole('button', { name: 'Change' }));
      const panel = screen.getByRole('dialog', { name: 'Who has access to HR' });
      await within(panel).findAllByRole('radio');

      const menu = await levelMenu(events, panel, 'Tom Lee', 'Can delete');
      await events.click(within(menu).getByRole('menuitem', { name: 'Remove access' }));

      await vi.waitFor(() => {
        expect(seen(strip() ?? document.body)).toContain('Only 2 people can see HR');
      });
      await events.click(
        within(panel).getByRole('radio', { name: 'Everyone in the organization' }),
      );
      await vi.waitFor(() => {
        expect(strip()).toBeNull();
      });
    });

    it('is not shown on a folder that is not limited', () => {
      const { strip } = showStrip('letters');

      expect(strip()).toBeNull();
    });
  });

  it('says so when the folder is gone', async () => {
    delete api.access.hr;
    const events = userEvent.setup();
    const open = tree.find('hr');
    if (!open) throw new Error('No HR');
    render(<WhoHasAccess open={open} me={owner} />);

    await events.click(screen.getByRole('button', { name: 'Who has access' }));

    expect(await screen.findByText("This folder isn't available any more.")).toBeTruthy();
    await act(async () => {
      await Promise.resolve();
    });
  });
});
