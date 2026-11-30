// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { TrashedDocument } from '@/trash-list';
import { TrashList } from './trash-list';

/** What the fake api is sent: every restore, by path. */
const api = vi.hoisted(() => ({ sent: [] as string[] }));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        api.sent.push(`${request.method} ${new URL(request.url).pathname}`);
        return Promise.resolve(new Response(null, { status: 204 }));
      },
    }),
}));

const trashed = (
  id: string,
  title: string,
  leftToOwnerAndAdmins: boolean,
  peopleWithAccess: TrashedDocument['peopleWithAccess'] = null,
): TrashedDocument => ({
  id,
  title,
  fileName: `${title}.pdf`,
  mimeType: 'application/pdf',
  sizeBytes: 1024,
  deletedAt: '2026-10-10T09:00:00.000Z',
  deletedBy: { id: 'u2', name: 'Lina Park', deactivated: false },
  deletedForGoodAt: '2026-11-09T09:00:00.000Z',
  leftToOwnerAndAdmins,
  limited: peopleWithAccess !== null,
  peopleWithAccess,
});

const contract = trashed('t1', 'Employment contract', true);
const bill = trashed('t2', 'March electricity bill', false);
const salary = trashed('t3', 'Salary agreement', true, [
  { id: 'u3', name: 'Sara Khan', deactivated: false },
]);

beforeEach(() => {
  api.sent = [];
});

afterEach(() => {
  cleanup();
});

function showTrash(items = [contract, bill]) {
  render(<TrashList firstPage={{ items, nextCursor: null }} canDeleteForGood />);
  return userEvent.setup();
}

const rowIds = () =>
  screen.getAllByRole('row').map((row) => row.getAttribute('data-trashed') ?? '');

describe('restoring from the Trash page', () => {
  it('restores a document at once when it goes back where it was', async () => {
    const user = showTrash();

    await user.click(screen.getByRole('button', { name: 'Restore March electricity bill' }));

    await waitFor(() => {
      expect(rowIds()).toEqual(['t1']);
    });
    expect(api.sent).toEqual(['POST /api/v1/trash/t2/restore']);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('warns first that everyone will see a document left to the Owner and Admins', async () => {
    const user = showTrash();

    await user.click(screen.getByRole('button', { name: 'Restore Employment contract' }));

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Restore “Employment contract” to the top?');
    expect(dialog.textContent).toContain('Everyone in the organization will be able to see this.');
    expect(api.sent).toEqual([]);

    await user.click(within(dialog).getByRole('button', { name: 'Restore' }));

    await waitFor(() => {
      expect(rowIds()).toEqual(['t2']);
    });
    expect(api.sent).toEqual(['POST /api/v1/trash/t1/restore']);
  });

  it('names the people with access to a limited document instead of everyone', async () => {
    const user = showTrash([salary]);

    await user.click(screen.getByRole('button', { name: 'Restore Salary agreement' }));

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(
      'Only the people with access to this document will see it: Sara Khan.',
    );
    expect(dialog.textContent).not.toContain('Everyone in the organization');
  });

  it('restores nothing when the warning is cancelled', async () => {
    const user = showTrash();

    await user.click(screen.getByRole('button', { name: 'Restore Employment contract' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    );

    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
    expect(api.sent).toEqual([]);
    expect(rowIds()).toEqual(['t1', 't2']);
  });
});
