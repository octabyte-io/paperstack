// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentAccessSection } from '@/components/documents/document-access-section';
import { DocumentRow } from '@/components/documents/document-row';
import type { AccessOnDocument, DocumentPerson } from '@/document-access';
import type { Document } from '@/document-list';
import type { Manager } from '@/folder-access';
import type { FolderLevel } from '@/levels';
import type { paths } from '@/lib/api/schema.gen';
import { expectLearnMore } from '@/testing/learn-more';

const user = (id: string, name: string) => ({ id, name, deactivated: false });
const sara = user('sara', 'Sara Hill');
const ali = user('ali', 'Ali Khan');
const lena = user('lena', 'Lena Brandt');

/**
 * The fake api: the access of the one document, changed as the api would, and every change sent
 * (method, path end and body), so tests can check the calls Undo makes.
 */
const api = vi.hoisted(() => ({
  access: undefined as unknown as AccessOnDocument,
  sent: [] as string[],
  /** Whether the document is still seen when read again. */
  seen: true,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
}));

/** The api's answer to one call on the document's access. */
function answerAccess(method: string, rest: string, body: unknown) {
  const { access } = api;
  if (method !== 'GET') api.sent.push(`${method} ${rest} ${JSON.stringify(body ?? null)}`);
  const person = /^\/people\/(\w+)$/.exec(rest)?.[1];
  const named = (id: string, level: FolderLevel): DocumentPerson => ({
    user: access.folder.people.find((seer) => seer.user.id === id)?.user ?? sara,
    level,
    savedLevel: level,
  });
  if (rest === '/limited') {
    const { limited, people = [] } = body as {
      limited: boolean;
      people?: { userId: string; level: FolderLevel }[];
    };
    access.limited = limited;
    access.people = people.map(({ userId, level }) => named(userId, level));
  } else if (person && method === 'PUT') {
    const { level } = body as { level: FolderLevel };
    access.people = [
      ...access.people.filter(({ user }) => user.id !== person),
      named(person, level),
    ];
  } else if (person) access.people = access.people.filter(({ user }) => user.id !== person);
  return Response.json(access);
}

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const { pathname } = new URL(request.url);
        const rest = /^\/api\/v1\/documents\/d1\/access(.*)$/.exec(pathname)?.[1];
        const body: unknown = request.method === 'PUT' ? await request.json() : undefined;
        if (rest !== undefined) return answerAccess(request.method, rest, body);
        if (!api.seen)
          return Response.json({ code: 'document_not_found', detail: '' }, { status: 404 });
        return Response.json({ ...salary, limited: api.access.limited });
      },
    }),
}));

const salary: Document = {
  id: 'd1',
  title: 'Salary agreement.pdf',
  fileName: 'salary.pdf',
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'manage',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: sara,
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: sara,
  tags: [],
  folder: { id: 'contracts', name: 'Contracts' },
  values: [],
};

const owner: Manager = { userId: 'jane', seesEverything: true };

beforeEach(() => {
  api.sent = [];
  api.seen = true;
  api.access = {
    limited: false,
    people: [],
    folder: {
      id: 'contracts',
      name: 'Contracts',
      people: [
        { user: ali, maxLevel: 'edit', limitedBy: 'folder' },
        { user: lena, maxLevel: 'view', limitedBy: 'folder' },
        { user: sara, maxLevel: 'manage', limitedBy: 'folder' },
      ],
      ownerAndAdmins: 1,
    },
  };
});

afterEach(() => {
  cleanup();
});

/** Shows the section on `document` for `manager`, with what reaches the page. */
function show(document: Document, manager: Manager | undefined) {
  const saved: Document[] = [];
  const lost: string[] = [];
  render(
    <DocumentAccessSection
      document={document}
      manager={manager}
      follow={{
        onSaved: (after) => saved.push(after),
        onLost: ({ id }) => lost.push(id),
      }}
    />,
  );
  return { section: screen.getByRole('region', { name: 'Who has access' }), saved, lost };
}

describe('"Who has access" in the details', () => {
  it("says a document follows its folder, and shows the folder's people on a tap", async () => {
    const events = userEvent.setup();
    const { section } = show(salary, owner);
    const line = await within(section).findByRole('button', { name: /Follows folder Contracts/ });
    await events.click(line);
    const people = within(section).getByRole('list', { name: "The folder's people" });
    expect(
      within(people)
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual([
      expect.stringContaining('Ali Khan'),
      expect.stringContaining('Lena Brandt'),
      expect.stringContaining('Sara Hill'),
      'Owner and Admins always have access',
    ]);
  });

  it('limits to the people picked once it says who loses access, and Undo follows again', async () => {
    const events = userEvent.setup();
    const { section, saved } = show(salary, owner);
    await events.click(await within(section).findByRole('button', { name: /Limit to chosen/ }));
    await events.click(within(section).getByRole('button', { name: 'Add Sara Hill' }));
    expect(within(section).getByRole('status').textContent).toBe(
      'Ali Khan and Lena Brandt will lose access to Salary agreement.pdf.',
    );
    await events.click(within(section).getByRole('button', { name: 'Limit' }));
    await screen.findByText('Only the chosen people can see Salary agreement.pdf now.');
    expect(api.sent).toEqual([
      'PUT /limited {"limited":true,"people":[{"userId":"sara","level":"manage"}]}',
    ]);
    await vi.waitFor(() => {
      expect(saved.at(-1)?.limited).toBe(true);
    });
    await events.click(screen.getByRole('button', { name: 'Undo' }));
    await vi.waitFor(() => {
      expect(api.sent.at(-1)).toBe('PUT /limited {"limited":false}');
    });
  });

  it('starts a Member manager on the list, and asks before they limit without themselves', async () => {
    const events = userEvent.setup();
    const { section, lost } = show(salary, { userId: 'sara', seesEverything: false });
    await events.click(await within(section).findByRole('button', { name: /Limit to chosen/ }));
    const list = within(section).getByRole('list', { name: 'People with access' });
    expect(within(list).getByText('· you')).toBeDefined();
    await events.click(
      within(list).getByRole('button', { name: 'Level of Sara Hill: Can manage access' }),
    );
    const menu = await screen.findByRole('menu');
    await events.click(within(menu).getByRole('menuitem', { name: 'Remove access' }));
    await events.click(within(section).getByRole('button', { name: 'Limit' }));
    const asking = screen.getByRole('alertdialog', {
      name: 'Lose access to “Salary agreement.pdf”?',
    });
    api.seen = false;
    await events.click(within(asking).getByRole('button', { name: 'Yes, limit it' }));
    await vi.waitFor(() => {
      expect(lost).toEqual(['d1']);
    });
  });

  it('greys the levels past what the folder gives, and Undo puts a removed person back', async () => {
    const events = userEvent.setup();
    api.access = {
      ...api.access,
      limited: true,
      people: [{ user: lena, level: 'view', savedLevel: 'edit' }],
    };
    const { section } = show({ ...salary, limited: true }, owner);
    await events.click(
      await within(section).findByRole('button', { name: 'Level of Lena Brandt: Can view' }),
    );
    const menu = await screen.findByRole('menu');
    const edit = within(menu).getByRole('menuitemradio', { name: /^Can edit/ });
    expect(edit.getAttribute('aria-disabled')).toBe('true');
    expect(edit.textContent).toContain('Contracts gives Lena View');
    await events.click(within(menu).getByRole('menuitem', { name: 'Remove access' }));
    await events.click(await screen.findByRole('button', { name: 'Undo' }));
    await vi.waitFor(() => {
      expect(api.sent).toEqual(['DELETE /people/lena null', 'PUT /people/lena {"level":"edit"}']);
    });
  });

  it('puts back the saved level on Undo of a level change, above what the folder gives now', async () => {
    const events = userEvent.setup();
    api.access = {
      ...api.access,
      limited: true,
      people: [{ user: ali, level: 'edit', savedLevel: 'manage' }],
    };
    const { section } = show({ ...salary, limited: true }, owner);
    await events.click(
      await within(section).findByRole('button', { name: 'Level of Ali Khan: Can edit' }),
    );
    const menu = await screen.findByRole('menu');
    await events.click(within(menu).getByRole('menuitemradio', { name: /^Can view/ }));
    await events.click(await screen.findByRole('button', { name: 'Undo' }));
    await vi.waitFor(() => {
      expect(api.sent).toEqual([
        'PUT /people/ali {"level":"view"}',
        'PUT /people/ali {"level":"manage"}',
      ]);
    });
  });

  it('asks in place before following the folder again, naming who gets access back', async () => {
    const events = userEvent.setup();
    api.access = {
      ...api.access,
      limited: true,
      people: [{ user: sara, level: 'edit', savedLevel: 'manage' }],
    };
    const { section } = show({ ...salary, limited: true }, owner);
    await events.click(
      await within(section).findByRole('button', { name: 'Follow Contracts again' }),
    );
    const asking = within(section).getByRole('group', { name: 'Follow Contracts again?' });
    expect(asking.textContent).toContain('Ali Khan and Lena Brandt will get access back.');
    await events.click(within(asking).getByRole('button', { name: 'Yes, follow Contracts again' }));
    await events.click(await screen.findByRole('button', { name: 'Undo' }));
    await vi.waitFor(() => {
      expect(api.sent).toEqual([
        'PUT /limited {"limited":false}',
        'PUT /limited {"limited":true,"people":[{"userId":"sara","level":"manage"}]}',
      ]);
    });
  });

  it('leaves out of the Undo of following again anyone who lost the folder meanwhile', async () => {
    const events = userEvent.setup();
    api.access = {
      ...api.access,
      limited: true,
      people: [
        { user: ali, level: 'edit', savedLevel: 'edit' },
        { user: lena, level: 'view', savedLevel: 'delete' },
      ],
    };
    const { section } = show({ ...salary, limited: true }, owner);
    await events.click(
      await within(section).findByRole('button', { name: 'Follow Contracts again' }),
    );
    api.access.folder.people = api.access.folder.people.filter(({ user }) => user.id !== 'ali');
    await events.click(
      within(section).getByRole('button', { name: 'Yes, follow Contracts again' }),
    );
    await events.click(await screen.findByRole('button', { name: 'Undo' }));
    await vi.waitFor(() => {
      expect(api.sent.at(-1)).toBe(
        'PUT /limited {"limited":true,"people":[{"userId":"lena","level":"delete"}]}',
      );
    });
  });

  it('only says the rule and their own level to someone without Manage access', () => {
    const { section } = show({ ...salary, limited: true, level: 'edit' }, owner);
    expect(section.textContent).toBe(
      'Who has accessLearn moreLimited to chosen peopleYou can edit.',
    );
  });

  it.each([
    ['who manages it', owner],
    ['who may only look', undefined],
  ])('links to "Limit one document" in the User guide for someone %s', (_, manager) => {
    const { section } = show(salary, manager);

    expectLearnMore(section, {
      topic: 'who can see what',
      page: 'user/access.md',
      heading: 'limit-one-document',
    });
  });
});

describe('the "Limited" tag on a row', () => {
  it('shows on a limited document only', () => {
    render(<DocumentRow document={{ ...salary, limited: true }} onOpen={() => undefined} />);
    render(<DocumentRow document={{ ...salary, id: 'd2' }} onOpen={() => undefined} />);
    const [limited, open] = screen.getAllByRole('row');
    expect(limited?.textContent).toContain('Limited');
    expect(open?.textContent).not.toContain('Limited');
  });
});
