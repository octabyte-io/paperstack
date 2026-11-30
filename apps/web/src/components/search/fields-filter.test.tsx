// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import createClient from 'openapi-fetch';
import type { Field } from '@/field-list';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
import type { ListedUser } from '@/user-list';
import { SearchBox } from './search-box';
import { SearchFilters } from './search-filters';
import { SearchTyping } from './search-typing';

/** Where the page went: each address pushed as a new history step, and each replaced. */
const router = vi.hoisted(() => ({ pushed: [] as string[], replaced: [] as string[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (address: string) => router.pushed.push(address),
    replace: (address: string) => router.replaced.push(address),
  }),
}));

const id = (n: number) => `0190a1b2-c3d4-7e5f-8a9b-0000000000${String(n).padStart(2, '0')}`;
const option = (n: number, name: string) => ({
  id: id(n),
  name,
  color: 'blue' as const,
  documentCount: 1,
});
const fields: Field[] = [
  { id: id(11), name: 'Customer', type: 'text', documentCount: 1 },
  { id: id(12), name: 'Due date', type: 'date', documentCount: 1 },
  {
    id: id(13),
    name: 'Kind',
    type: 'select',
    documentCount: 1,
    options: [option(21, 'Invoice'), option(22, 'Credit note')],
  },
  { id: id(14), name: 'Owner', type: 'user', allowMultiple: false, documentCount: 1 },
];
const users: ListedUser[] = [
  { id: id(31), name: 'Sara Khan', email: 'sara@example.com', deactivated: false },
];
const me: ListedUser = { id: id(32), name: 'Jane', email: 'jane@example.com', deactivated: false };

// The user list (asked by the walk's people step) answers the users above.
vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: () => Promise.resolve(Response.json({ items: users, nextCursor: null })),
    }),
}));

/** The search page's top-bar box and filter row, for an address holding the search words `words`. */
function openPage(words: string, loaded: readonly Field[] | 'failed' = fields) {
  window.history.replaceState(null, '', `/search?q=${encodeURIComponent(words)}`);
  return render(
    <SearchTyping words={words}>
      <SearchBox />
      <SearchFilters tags={[]} fields={loaded} users={users} me={me} />
    </SearchTyping>,
  );
}

const box = () => screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search documents' });
const fieldsButton = () =>
  within(screen.getByRole('group', { name: 'Filters' })).getByRole('button', { name: /^Fields/ });
const address = (words: string) => `/search?q=${encodeURIComponent(words)}`;
const lines = () =>
  within(screen.getByRole('list', { name: 'Field words' }))
    .getAllByRole('listitem')
    .map((line) => line.textContent);
const onlyInBoxLine = 'Some field words are only in the search box – edit them there.';

async function openFields() {
  await userEvent.click(fieldsButton());
}

beforeEach(() => {
  fakeScreenWidth(false);
});

afterEach(() => {
  cleanup();
  router.pushed.length = 0;
  router.replaced.length = 0;
});

describe('the Fields button', () => {
  it.each([
    ['invoice', 'Fields', false],
    ['invoice CUSTOMER:acme', 'Fields: Customer', true],
    ['customer:acme invoice "due date":<2026-11-01', 'Fields: Customer +1', true],
    ['invoice vendor:x', 'Fields', true],
  ])('reads %j as %j', (words, label, active) => {
    openPage(words);

    expect(fieldsButton().textContent).toBe(label);
    expect(fieldsButton().dataset.active).toBe(active ? 'true' : undefined);
  });

  it('lists each field word it can draw as a line in plain words', async () => {
    openPage(
      'invoice customer:Acme kind:invoice,"credit note" owner:me,SARA@example.com no:"Due date"',
    );

    await openFields();

    expect(lines()).toEqual([
      'Customer contains Acme',
      'Kind is Invoice or Credit note',
      'Owner is me or Sara Khan',
      'Due date is empty',
    ]);
    expect(screen.queryByText(onlyInBoxLine)).toBeNull();
  });

  it('says field words it cannot draw are only in the box, drawing those it can', async () => {
    openPage('invoice customer:acme -customer:x vendor:x kind:gone');

    await openFields();

    expect(lines()).toEqual(['Customer contains acme']);
    expect(screen.getByText(onlyInBoxLine)).not.toBeNull();
  });

  it('says so in its menu when the fields could not be loaded', async () => {
    openPage('invoice', 'failed');

    await openFields();

    expect(screen.getByText('Fields could not be loaded. Reload the page.')).not.toBeNull();
  });
});

describe('removing a field word', () => {
  it('cuts its word out of the box wherever it sits and searches at once', async () => {
    openPage('invoice customer:acme  paid has:Customer');
    await openFields();

    await userEvent.click(screen.getByRole('button', { name: 'Remove Customer contains acme' }));

    expect(box().value).toBe('invoice  paid has:Customer');
    expect(router.pushed).toEqual([address('invoice  paid has:Customer')]);
  });
});

describe('adding a condition through the walk', () => {
  it('writes a text condition as a field word at the end of the box, keeping unsent typing', async () => {
    openPage('invoice');
    await userEvent.type(box(), ' acme');
    await openFields();

    await userEvent.click(screen.getByRole('button', { name: 'Add a condition' }));
    await userEvent.click(screen.getByRole('option', { name: 'Customer' }));
    await userEvent.click(screen.getByRole('option', { name: 'is' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Value' }), 'Acme Ltd');
    await userEvent.click(screen.getByRole('button', { name: 'Add to filter' }));

    expect(box().value).toBe('invoice acme Customer:="Acme Ltd"');
    expect(router.pushed).toEqual([address('invoice acme Customer:="Acme Ltd"')]);
  });

  it('quotes a field name with a space, and writes a date picked in the calendar', async () => {
    openPage('invoice');
    await openFields();

    await userEvent.click(screen.getByRole('button', { name: 'Add a condition' }));
    await userEvent.click(screen.getByRole('option', { name: 'Due date' }));
    await userEvent.click(screen.getByRole('option', { name: 'before' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Type a date' }), '2026-11-01{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Add to filter' }));

    expect(box().value).toBe('invoice "Due date":<2026-11-01');
  });

  it('writes options by name in one comma word', async () => {
    openPage('invoice');
    await openFields();

    await userEvent.click(screen.getByRole('button', { name: 'Add a condition' }));
    await userEvent.click(screen.getByRole('option', { name: 'Kind' }));
    await userEvent.click(screen.getByRole('option', { name: 'is any of' }));
    await userEvent.click(screen.getByRole('option', { name: 'Invoice' }));
    await userEvent.click(screen.getByRole('option', { name: 'Credit note' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add to filter' }));

    expect(box().value).toBe('invoice Kind:Invoice,"Credit note"');
  });

  it('writes users by email', async () => {
    openPage('invoice');
    await openFields();

    await userEvent.click(screen.getByRole('button', { name: 'Add a condition' }));
    await userEvent.click(screen.getByRole('option', { name: 'Owner' }));
    await userEvent.click(screen.getByRole('option', { name: 'is any of' }));
    await userEvent.click(await screen.findByRole('option', { name: /^Sara Khan/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add to filter' }));

    expect(box().value).toBe('invoice Owner:sara@example.com');
  });

  it('works from the keyboard, Esc going back a step without closing the menu', async () => {
    openPage('invoice');
    fieldsButton().focus();

    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('cus{Enter}');
    expect(screen.getByRole('listbox', { name: 'Conditions on Customer' })).not.toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('listbox', { name: 'Fields' })).not.toBeNull();

    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await userEvent.keyboard('Acme{Enter}');
    expect(box().value).toBe('invoice Customer:Acme');
  });
});

describe('the caps', () => {
  it('stops adding at 5 field words, saying so, while removing still works', async () => {
    openPage('a:1 b:2 c:3 d:4 customer:acme');
    await openFields();

    expect(screen.getByText('A search holds at most 5 field words')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Add a condition' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Remove Customer contains acme' }));
    expect(router.pushed).toEqual([address('a:1 b:2 c:3 d:4')]);
  });

  it('stops adding at 10 key words with the shared note', async () => {
    openPage('tag:a tag:b tag:c tag:d tag:e tag:f tag:g tag:h tag:i type:pdf');
    await openFields();

    expect(screen.getByText('A search holds at most 10 key words')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Add a condition' })).toBeNull();
  });
});

describe('Clear', () => {
  it('cuts every field word, ones it cannot draw too, keeping every other word', async () => {
    openPage('invoice customer:acme -kind:x vendor:y tag:paid has:Customer');
    await openFields();

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));

    expect(box().value).toBe('invoice tag:paid');
    expect(router.pushed).toEqual([address('invoice tag:paid')]);
  });

  it('is offered only while the words hold a field word', async () => {
    openPage('invoice tag:paid');
    await openFields();

    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  });
});

describe('on a phone', () => {
  it('opens the menu as a bottom sheet', async () => {
    fakeScreenWidth(true);
    openPage('invoice customer:acme');

    await openFields();

    const sheet = screen.getByRole('dialog', { name: 'Fields' });
    expect(within(sheet).getByRole('button', { name: 'Add a condition' })).not.toBeNull();
  });
});
