// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentDetails } from '@/components/documents/document-details';
import type { Document } from '@/document-list';
import type { Field } from '@/field-list';
import { folderTree } from '@/folder-tree';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';

/** A user as documents name them. */
interface ValueUser {
  id: string;
  name: string;
  deactivated: boolean;
}

/** A request the fake api was sent to change a value. */
interface Sent {
  method: string;
  path: string;
  body?: unknown;
}

/**
 * The fake api: the organization's fields and users (the user list leaves out deactivated ones,
 * finds by `q` and answers 4 at a time), what it was sent, and how it answers a value change (the
 * document with that field set to the users sent, unless `refusal` says otherwise).
 */
const api = vi.hoisted(() => ({
  fields: [] as Field[],
  users: [] as ValueUser[],
  asked: [] as string[],
  sent: [] as Sent[],
  document: undefined as Document | undefined,
  refusal: undefined as { status: number; code: string; detail: string } | undefined,
}));

/** How many users the fake user list answers at a time. */
const usersPerPage = 4;

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const url = new URL(request.url);
        const path = url.pathname;
        if (path === '/api/v1/fields')
          return Response.json({ items: api.fields, nextCursor: null });
        if (path === '/api/v1/users') {
          api.asked.push(url.search);
          const q = (url.searchParams.get('q') ?? '').toLowerCase();
          const from = Number(url.searchParams.get('cursor') ?? '0');
          const found = api.users
            .filter((user) => !user.deactivated && user.name.toLowerCase().includes(q))
            .sort((a, b) => a.name.localeCompare(b.name))
            .map(({ id, name, deactivated }) => ({ id, name, deactivated }));
          const to = from + usersPerPage;
          return Response.json({
            items: found.slice(from, to),
            nextCursor: to < found.length ? String(to) : null,
          });
        }
        const text = await request.text();
        api.sent.push({
          method: request.method,
          path,
          ...(text ? { body: JSON.parse(text) as unknown } : {}),
        });
        if (api.refusal) {
          const { status, code, detail } = api.refusal;
          return Response.json(
            { type: 'about:blank', title: 'Refused', status, code, detail },
            { status },
          );
        }
        const fieldId = path.split('/').at(-1) ?? '';
        const ids = request.method === 'PUT' ? (JSON.parse(text) as { value: string[] }).value : [];
        const rest = (api.document?.values ?? []).filter((value) => value.fieldId !== fieldId);
        const set = ids.length
          ? [{ fieldId, value: ids.map((id) => api.users.find((user) => user.id === id)) }]
          : [];
        return Response.json({ ...api.document, values: [...rest, ...set] });
      },
    }),
}));

const user = (id: string, name: string, deactivated = false): ValueUser => ({
  id,
  name,
  deactivated,
});

const me = user('me', 'Ada Park');
const ben = user('u1', 'Ben Ortiz');
const sara = user('u2', 'Sara Hill');
const sam = user('u3', 'Sam Reed');
const zoe = user('u4', 'Zoe Quinn');
const gone = user('u5', 'Gil Stone', true);

const reviewer: Field = {
  id: 'f1',
  name: 'Reviewer',
  type: 'user',
  allowMultiple: false,
  documentCount: 0,
};
const approvers: Field = { ...reviewer, id: 'f2', name: 'Approvers', allowMultiple: true };

const contract: Document = {
  id: 'd1',
  title: 'Supply contract',
  fileName: 'supply-contract.pdf',
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'delete',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: sara,
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: sara,
  tags: [],
  folder: null,
  values: [],
};

beforeEach(() => {
  api.fields = [reviewer, approvers];
  api.users = [me, ben, sara, sam, zoe, gone];
  api.asked = [];
  api.sent = [];
  api.document = contract;
  api.refusal = undefined;
  fakeScreenWidth(false);
});

afterEach(() => {
  cleanup();
});

/** The details panel, open on `document` for Ada, showing each saved document as the api answered it. */
function Panel({ document, canEdit }: { document: Document; canEdit: boolean }) {
  const [shown, setShown] = useState(document);
  return (
    <DocumentDetails
      document={shown}
      open
      onClose={() => undefined}
      canEdit={canEdit}
      canDownload
      canCreateTags={false}
      me={{ id: me.id, name: me.name, email: 'ada@example.com', deactivated: false }}
      onSaved={(saved) => {
        api.document = saved;
        setShown(saved);
      }}
      tree={folderTree([])}
      topLevel="delete"
      onMove={() => Promise.resolve(undefined)}
      onFolderMade={() => undefined}
    />
  );
}

/** Opens the panel on `contract` with `values`, for someone who may (or may not) edit it. */
function openPanel(values: Document['values'] = [], canEdit = true) {
  const document = { ...contract, values };
  api.document = document;
  render(<Panel document={document} canEdit={canEdit} />);
  return userEvent.setup();
}

/** The line of the user field named `name`, once the field list has come. */
async function line(name: string): Promise<HTMLElement> {
  const card = await screen.findByRole('region', { name: 'Fields' });
  const term = within(card).getByText(name, { selector: 'dt' });
  const found = term.parentElement;
  if (!found) throw new Error(`No line for ${name}`);
  return found;
}

/** The names of the users on the line, in order. */
function chips(on: HTMLElement): string[] {
  return within(on)
    .queryAllByRole('button', { name: /^Remove / })
    .map((button) => button.getAttribute('aria-label')?.replace('Remove ', '') ?? '');
}

/** The options the open drop-down offers, each as its text. */
async function options(): Promise<string[]> {
  const list = await screen.findByRole('listbox');
  await waitFor(() => {
    expect(within(list).queryAllByRole('option').length).toBeGreaterThan(0);
  });
  return within(list)
    .getAllByRole('option')
    .map((option) => option.textContent);
}

/** The value bodies sent to the api for field `fieldId`, `null` for a clear. */
const sentFor = (fieldId: string) =>
  api.sent
    .filter((sent) => sent.path === `/api/v1/documents/d1/fields/${fieldId}`)
    .map((sent) => (sent.method === 'DELETE' ? null : sent.body));

describe('picking users in the Fields card', () => {
  it('opens "Me" first, then active teammates A to Z, more loading as the list scrolls', async () => {
    const pick = openPanel();
    const reviewerLine = await line('Reviewer');

    await pick.click(within(reviewerLine).getByRole('combobox'));

    expect(await options()).toEqual(['APAda ParkMe', 'BOBen Ortiz', 'SRSam Reed', 'SHSara Hill']);
    fireEvent.scroll(screen.getByRole('listbox'));
    await waitFor(async () => {
      expect(await options()).toContain('ZQZoe Quinn');
    });
    expect(await options()).not.toContain('GSGil Stone');
  });

  it('narrows the teammates by what is typed, asking the user list with q', async () => {
    const pick = openPanel();
    const reviewerLine = await line('Reviewer');

    await pick.type(within(reviewerLine).getByRole('combobox'), 'sa');

    await waitFor(async () => {
      expect(await options()).toEqual(['SRSam Reed', 'SHSara Hill']);
    });
    expect(api.asked).toContain('?q=sa');
  });

  it('picks with ↑ ↓ and Enter, saves at once, and Undo sends the earlier list back', async () => {
    const pick = openPanel([{ fieldId: 'f2', value: [ben] }]);
    const approversLine = await line('Approvers');
    await pick.click(within(approversLine).getByRole('combobox'));
    expect(await options()).toEqual(['APAda ParkMe', 'SRSam Reed', 'SHSara Hill']);

    await pick.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}{Enter}');

    await waitFor(() => {
      expect(chips(approversLine)).toEqual(['Ben Ortiz', 'Sam Reed']);
    });
    expect(sentFor('f2')).toEqual([{ value: ['u1', 'u3'] }]);
    expect(await screen.findByText("Added 'Sam Reed' to 'Approvers'")).toBeTruthy();
    expect(await options()).toEqual(['APAda ParkMe', 'SHSara Hill']);

    await pick.click(screen.getByRole('button', { name: 'Undo' }));

    await waitFor(() => {
      expect(chips(approversLine)).toEqual(['Ben Ortiz']);
    });
    expect(sentFor('f2')).toEqual([{ value: ['u1', 'u3'] }, { value: ['u1'] }]);
  });

  it('replaces the user of a one-user field on a new pick', async () => {
    const pick = openPanel([{ fieldId: 'f1', value: [ben] }]);
    const reviewerLine = await line('Reviewer');

    await pick.type(within(reviewerLine).getByRole('combobox'), 'sara');
    await waitFor(async () => {
      expect(await options()).toEqual(['SHSara Hill']);
    });
    await pick.click(screen.getByRole('option', { name: /Sara Hill/ }));

    await waitFor(() => {
      expect(chips(reviewerLine)).toEqual(['Sara Hill']);
    });
    expect(sentFor('f1')).toEqual([{ value: ['u2'] }]);
    expect(await screen.findByText("Set 'Reviewer' to 'Sara Hill'")).toBeTruthy();
  });

  it('closes the drop-down with Esc, and Backspace in the empty box removes the last user', async () => {
    const pick = openPanel([{ fieldId: 'f2', value: [ben, sara] }]);
    const approversLine = await line('Approvers');
    await pick.click(within(approversLine).getByRole('combobox'));
    await options();

    await pick.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await pick.keyboard('{Backspace}');

    await waitFor(() => {
      expect(chips(approversLine)).toEqual(['Ben Ortiz']);
    });
    expect(sentFor('f2')).toEqual([{ value: ['u1'] }]);
    expect(await screen.findByText("Removed 'Sara Hill' from 'Approvers'")).toBeTruthy();
  });

  it('removes a user with ×, clearing the field when it was the last', async () => {
    const pick = openPanel([{ fieldId: 'f1', value: [ben] }]);
    const reviewerLine = await line('Reviewer');

    await pick.click(within(reviewerLine).getByRole('button', { name: 'Remove Ben Ortiz' }));

    await waitFor(() => {
      expect(chips(reviewerLine)).toEqual([]);
    });
    expect(sentFor('f1')).toEqual([null]);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  });

  it('removes a deactivated user with ×, saying they cannot be added back, with no Undo', async () => {
    const pick = openPanel([{ fieldId: 'f2', value: [gone, ben] }]);
    const approversLine = await line('Approvers');

    await pick.click(within(approversLine).getByRole('button', { name: 'Remove Gil Stone' }));

    await waitFor(() => {
      expect(chips(approversLine)).toEqual(['Ben Ortiz']);
    });
    expect(sentFor('f2')).toEqual([{ value: ['u1'] }]);
    expect(
      await screen.findByText(
        "Removed 'Gil Stone' from 'Approvers'. Gil Stone can't be added back while deactivated.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('puts the line back and shows the error when a save fails', async () => {
    api.refusal = { status: 500, code: 'internal', detail: 'Boom' };
    const pick = openPanel([{ fieldId: 'f2', value: [ben] }]);
    const approversLine = await line('Approvers');

    await pick.click(within(approversLine).getByRole('button', { name: 'Remove Ben Ortiz' }));

    expect((await screen.findByRole('alert')).textContent).toContain("'Approvers' wasn't cleared.");
    expect(chips(approversLine)).toEqual(['Ben Ortiz']);
  });

  it('says a teammate deactivated meanwhile cannot be picked', async () => {
    api.refusal = {
      status: 409,
      code: 'user_deactivated',
      detail: "Sara Hill is deactivated and can't be picked.",
    };
    const pick = openPanel();
    const reviewerLine = await line('Reviewer');
    await pick.type(within(reviewerLine).getByRole('combobox'), 'sara');
    await waitFor(async () => {
      expect(await options()).toEqual(['SHSara Hill']);
    });

    await pick.keyboard('{Enter}');

    expect((await screen.findByRole('alert')).textContent).toBe(
      "Sara Hill is deactivated and can't be picked.",
    );
    expect(chips(reviewerLine)).toEqual([]);
  });

  it('claims an empty field with one tap on "Me"', async () => {
    const pick = openPanel();
    const reviewerLine = await line('Reviewer');

    await pick.click(within(reviewerLine).getByRole('button', { name: 'Me' }));

    await waitFor(() => {
      expect(chips(reviewerLine)).toEqual(['Ada Park']);
    });
    expect(sentFor('f1')).toEqual([{ value: ['me'] }]);
    expect(within(reviewerLine).queryByRole('button', { name: 'Me' })).toBeNull();
  });

  it('shows "Add me" on a many-user field until Ada is in it', async () => {
    const pick = openPanel([{ fieldId: 'f2', value: [ben] }]);
    const approversLine = await line('Approvers');

    await pick.click(within(approversLine).getByRole('button', { name: 'Add me' }));

    await waitFor(() => {
      expect(chips(approversLine)).toEqual(['Ben Ortiz', 'Ada Park']);
    });
    expect(sentFor('f2')).toEqual([{ value: ['u1', 'me'] }]);
    expect(within(approversLine).queryByRole('button', { name: 'Add me' })).toBeNull();
  });

  it('gives a Viewer no box, ×, "Me" or "Add me"', async () => {
    openPanel([{ fieldId: 'f2', value: [ben] }], false);
    const approversLine = await line('Approvers');

    expect(within(approversLine).queryByRole('combobox')).toBeNull();
    expect(within(approversLine).queryByRole('button')).toBeNull();
  });
});
