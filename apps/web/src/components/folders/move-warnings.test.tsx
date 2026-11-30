// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentFolderField } from '@/components/documents/document-folder-field';
import { useMoveFolder } from '@/components/folders/move-folder-dialog';
import type { Document } from '@/document-list';
import { type Folder, folderTree } from '@/folder-tree';
import type { FolderLevel } from '@/levels';
import type { paths } from '@/lib/api/schema.gen';

/** The fake api: the folder moves it got, and a refusal to answer them with, if any. */
const api = vi.hoisted(() => ({
  moves: [] as { id: string; parentId: string | null; trimAccess?: boolean }[],
  refuse: undefined as { status: number; body: unknown } | undefined,
  /** The documents a move without `trimAccess` would take people off, refused for that. */
  losing: undefined as unknown[] | undefined,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
}));

const folder = (id: string, name: string, parentId: string | null, limited = false): Folder => ({
  id,
  parentId,
  name,
  limited,
  documentCount: 0,
  level: 'delete',
  createdAt: '2026-10-12T09:00:00.000Z',
  updatedAt: '2026-10-12T09:00:00.000Z',
});

// What Sara sees: HR is limited (Contracts follows it), Archive and Sales are open. The api lists
// only the folders she can see, so a folder hidden from her (Board) is not in the list at all.
const folders = [
  folder('hr', 'HR', null, true),
  folder('contracts', 'Contracts', 'hr'),
  folder('archive', 'Archive', null),
  folder('sales', 'Sales', null),
];

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const id = /^\/api\/v1\/folders\/([\w-]+)$/.exec(new URL(request.url).pathname)?.[1];
        const moved = folders.find((each) => each.id === id);
        if (request.method !== 'PATCH' || !moved)
          return Response.json({ code: 'not_found', detail: '' }, { status: 404 });
        const { parentId, trimAccess } = (await request.json()) as {
          parentId: string | null;
          trimAccess?: boolean;
        };
        api.moves.push({ id: moved.id, parentId, ...(trimAccess && { trimAccess }) });
        if (api.losing && !trimAccess) {
          const body = { ...losingRefusal, losingAccess: api.losing };
          return Response.json(body, { status: 409 });
        }
        if (api.refuse) return Response.json(api.refuse.body, { status: api.refuse.status });
        return Response.json({ ...moved, parentId });
      },
    }),
}));

const refusal = {
  status: 403,
  code: 'more_people_would_see',
  title: 'Forbidden',
  detail: 'Only an Owner or Admin can move this, because more people would see it.',
};

const losingRefusal = {
  status: 409,
  code: 'people_would_lose_access',
  title: 'Conflict',
  detail: "Some people with access won't be able to see it there.",
};

beforeEach(() => {
  api.moves = [];
  api.refuse = undefined;
  api.losing = undefined;
  Element.prototype.scrollIntoView = () => undefined;
});

afterEach(() => {
  cleanup();
});

/**
 * The Move to… dialog for one folder, opened by a button, for someone who `seesEverything` or not,
 * with `topLevel` at the top.
 */
function MoveFolder({
  id,
  seesEverything,
  topLevel = 'delete',
}: {
  id: string;
  seesEverything: boolean;
  topLevel?: FolderLevel;
}) {
  const move = useMoveFolder(folders, seesEverything, topLevel);
  const moving = folders.find((each) => each.id === id);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (moving) move.start(moving);
        }}
      >
        Open Move to…
      </button>
      {move.view}
    </>
  );
}

/** Opens Move to… for folder `id`, picks the row named `to` and presses Move here. */
async function moveFolderTo(id: string, to: string, seesEverything = false) {
  const user = userEvent.setup();
  render(<MoveFolder id={id} seesEverything={seesEverything} />);
  await user.click(screen.getByRole('button', { name: 'Open Move to…' }));
  const tree = await screen.findByRole('tree', { name: 'Folders' });
  await user.click(within(tree).getByRole('treeitem', { name: new RegExp(`^${to}`) }));
  await user.click(screen.getByRole('button', { name: 'Move here' }));
  return user;
}

describe('the folder picker', () => {
  it('lists only the folders the api lists, with the people icon on limited ones and “Current” kept at the end', async () => {
    const user = userEvent.setup();
    render(<MoveFolder id="contracts" seesEverything={false} />);
    await user.click(screen.getByRole('button', { name: 'Open Move to…' }));

    const rows = within(await screen.findByRole('tree', { name: 'Folders' })).getAllByRole(
      'treeitem',
    );
    expect(rows.map((row) => row.textContent)).toEqual([
      'Documents (no folder)',
      'Archive',
      'HRCurrent',
      'ContractsThe folder itself',
      'Sales',
    ]);
    const hr = rows[2];
    expect(hr && within(hr).getByRole('img', { name: 'Limited' })).toBeTruthy();
    expect(within(rows[1] as HTMLElement).queryByRole('img', { name: 'Limited' })).toBeNull();
  });

  it('greys out the top when the top level is below Edit, and won’t move there', async () => {
    const user = userEvent.setup();
    render(<MoveFolder id="contracts" seesEverything={false} topLevel="upload" />);
    await user.click(screen.getByRole('button', { name: 'Open Move to…' }));
    const tree = await screen.findByRole('tree', { name: 'Folders' });

    const top = within(tree).getByRole('treeitem', { name: /^Documents/ });
    expect(top.textContent).toBe('Documents (no folder)Your level is too low');
    expect(top.getAttribute('aria-disabled')).toBe('true');
    await user.click(top);
    expect(screen.getByText("Can't move here: your level is too low")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Move here' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
  });
});

describe('the warning after picking where a folder goes', () => {
  it('warns that only HR’s people will see it, then moves on Move', async () => {
    const user = await moveFolderTo('sales', 'HR');

    const dialog = await screen.findByRole('alertdialog', { name: 'Move “Sales” to HR?' });
    expect(dialog.textContent).toContain('Only the people with access to HR will see this.');
    expect(api.moves).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));

    expect(await screen.findByText('Moved Sales to HR')).toBeTruthy();
    expect(api.moves).toEqual([{ id: 'sales', parentId: 'hr' }]);
  });

  it('moves nothing when the warning is cancelled', async () => {
    const user = await moveFolderTo('sales', 'HR');

    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(api.moves).toEqual([]);
    expect(screen.getByRole('button', { name: 'Move here' })).toBeTruthy();
  });

  it('warns the Owner and Admins first when more people would see it', async () => {
    const user = await moveFolderTo('contracts', 'Documents', true);

    const dialog = await screen.findByRole('alertdialog', {
      name: 'Move “Contracts” to Documents?',
    });
    expect(dialog.textContent).toContain(
      'More people will see this: everyone in the organization.',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));

    expect(api.moves).toEqual([{ id: 'contracts', parentId: null }]);
  });

  it('gives a Member’s widening move the api’s refusal, with no warning first', async () => {
    api.refuse = { status: 403, body: refusal };

    await moveFolderTo('contracts', 'Documents');

    expect((await screen.findByRole('alert')).textContent).toBe(refusal.detail);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.moves).toEqual([{ id: 'contracts', parentId: null }]);
  });

  it('moves at once when who sees it doesn’t change', async () => {
    await moveFolderTo('sales', 'Archive');

    expect(await screen.findByText('Moved Sales to Archive')).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.moves).toEqual([{ id: 'sales', parentId: 'archive' }]);
  });
});

describe('the warning when a folder move would take people off limited documents inside', () => {
  const priya = { id: '0190a1b2-c3d4-7e5f-8a9b-0000000000a1', name: 'Priya', deactivated: false };

  /** Moves Sales into HR past the first warning, which the api then refuses for `losing`. */
  async function refusedMove() {
    api.losing = [
      { id: '0190a1b2-c3d4-7e5f-8a9b-0000000000d1', title: 'NDA.pdf', people: [priya] },
      { id: '0190a1b2-c3d4-7e5f-8a9b-0000000000d2', title: 'Offer.pdf', someone: true },
    ];
    const user = await moveFolderTo('sales', 'HR');
    const first = await screen.findByRole('alertdialog', { name: 'Move “Sales” to HR?' });
    await user.click(within(first).getByRole('button', { name: 'Move' }));
    return { user, dialog: await screen.findByRole('alertdialog', { name: 'Move anyway?' }) };
  }

  it('lists each document once and moves on Move anyway, taking those people off', async () => {
    const { user, dialog } = await refusedMove();

    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Priya will lose access to NDA.pdf.',
      "Some people with access to Offer.pdf won't be able to see it in HR.",
    ]);
    await user.click(within(dialog).getByRole('button', { name: 'Move anyway' }));

    expect(await screen.findByText('Moved Sales to HR')).toBeTruthy();
    expect(api.moves).toEqual([
      { id: 'sales', parentId: 'hr' },
      { id: 'sales', parentId: 'hr', trimAccess: true },
    ]);
  });

  it('moves nothing when cancelled, and the dialog stays open', async () => {
    const { user, dialog } = await refusedMove();

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(api.moves).toEqual([{ id: 'sales', parentId: 'hr' }]);
    expect(screen.getByRole('button', { name: 'Move here' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the warning after picking a document’s folder', () => {
  const document = { id: 'offer', title: 'Offer.pdf', folder: { id: 'sales', name: 'Sales' } };

  function renderField(seesEverything = false, inside = document.folder) {
    const move = vi.fn(() => Promise.resolve(undefined));
    render(
      <DocumentFolderField
        document={{ ...document, folder: inside } as unknown as Document}
        tree={folderTree(folders)}
        topLevel="delete"
        canMove
        seesEverything={seesEverything}
        move={move}
        folderMade={() => undefined}
      />,
    );
    return move;
  }

  async function pick(name: string) {
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Sales|HR|No folder/ }));
    const tree = await screen.findByRole('tree', { name: 'Folders' });
    const row = within(tree).getByRole('treeitem', { name: new RegExp(`^${name}`) });
    const limited = within(row).queryByRole('img', { name: 'Limited' }) !== null;
    await user.click(row);
    return { user, limited };
  }

  it('marks limited folders and warns before filing it into HR', async () => {
    const move = renderField();

    const { user, limited } = await pick('HR');

    expect(limited).toBe(true);
    const dialog = await screen.findByRole('alertdialog', { name: 'Move “Offer.pdf” to HR?' });
    expect(dialog.textContent).toContain('Only the people with access to HR will see this.');
    expect(move).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(move).toHaveBeenCalledWith('hr');
  });

  it('warns the Owner and Admins before taking it out of HR', async () => {
    const move = renderField(true, { id: 'hr', name: 'HR' });

    const { user } = await pick('No folder');

    const dialog = await screen.findByRole('alertdialog', {
      name: 'Move “Offer.pdf” to Documents?',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(move).toHaveBeenCalledWith(null);
  });

  it('moves at once when who sees it doesn’t change', async () => {
    const move = renderField();

    const { limited } = await pick('Archive');

    expect(limited).toBe(false);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(move).toHaveBeenCalledWith('archive');
  });
});
