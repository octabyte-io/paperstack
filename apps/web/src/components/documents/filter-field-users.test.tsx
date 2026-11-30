// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Field } from '@/field-list';
import { readFilter } from '@/filter-address';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
import type { ListedUser } from '@/user-list';
import { FilterProvider } from './document-filter';
import { FilterField } from './filter-field';

/** Each address the page was sent to. */
const router = vi.hoisted(() => ({ pushed: [] as string[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (address: string) => router.pushed.push(address),
    replace: () => undefined,
  }),
}));

const id = (n: number) => `0190a1b2-c3d4-7e5f-8a9b-0000000000${String(n).padStart(2, '0')}`;
const jane: ListedUser = {
  id: id(1),
  name: 'Jane Müller',
  email: 'jane@example.com',
  deactivated: false,
};
const sara: ListedUser = {
  id: id(2),
  name: 'Sara Hill',
  email: 'sara@example.com',
  deactivated: false,
};
const tom: ListedUser = {
  id: id(3),
  name: 'Tom Reed',
  email: 'tom@example.com',
  deactivated: true,
};
const everyone = [jane, sara, tom];

/** The user list calls the page made, as their queries. */
const asked = vi.hoisted(() => ({ users: [] as string[] }));

// The user list answers the users whose names hold `q`, deactivated ones only when asked for;
// the tag list answers no tags.
vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const url = new URL(request.url);
        if (url.pathname !== '/api/v1/users') {
          return Promise.resolve(Response.json({ items: [], nextCursor: null }));
        }
        asked.users.push(url.search);
        const q = url.searchParams.get('q')?.toLowerCase() ?? '';
        const withDeactivated = url.searchParams.get('deactivated') === 'include';
        const items = everyone.filter(
          (user) => user.name.toLowerCase().includes(q) && (withDeactivated || !user.deactivated),
        );
        return Promise.resolve(Response.json({ items, nextCursor: null }));
      },
    }),
}));

const reviewer: Field = {
  id: id(11),
  name: 'Reviewer',
  type: 'user',
  allowMultiple: false,
  documentCount: 1,
};
const approvers: Field = {
  id: id(12),
  name: 'Approvers',
  type: 'user',
  allowMultiple: true,
  documentCount: 1,
};
const fields = [reviewer, approvers];

beforeEach(() => {
  fakeScreenWidth(false);
  router.pushed = [];
  asked.users = [];
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The filter field on the page at `address`, signed in as Jane, naming users from `users`. */
function showFilterAt(address: string, users: readonly ListedUser[] = everyone) {
  window.history.replaceState(null, '', address);
  const params = new URL(address, 'http://x').searchParams;
  const { filter } = readFilter({ tag: params.getAll('tag'), field: params.getAll('field') });
  return (
    <FilterProvider
      chosen={[]}
      dropped={[]}
      conditions={filter.conditions}
      fields={fields}
      users={users}
      me={jane}
    >
      <FilterField />
    </FilterProvider>
  );
}

function showFilter(address = '/') {
  const shown = render(showFilterAt(address));
  return { user: userEvent.setup(), shown };
}

const box = () => screen.getByRole('combobox', { name: 'Filter by tag or field' });

/** The options of the user list for `field`, once the user list answered. */
async function usersOffered(field: Field) {
  const list = await screen.findByRole('listbox', { name: `Users for ${field.name}` });
  await within(list).findAllByRole('option');
  return within(list)
    .getAllByRole('option')
    .map((option) => option.textContent);
}

/** Picks `field` from the suggestions and its condition `condition`. */
async function walkTo(user: ReturnType<typeof userEvent.setup>, field: Field, condition: string) {
  await user.type(box(), field.name.slice(0, 3));
  await user.click(within(screen.getByRole('group', { name: 'Fields' })).getByRole('option'));
  await user.click(screen.getByRole('option', { name: condition }));
}

/** The words on the filter's chips. */
const chipWords = () =>
  within(within(box().closest('label') ?? document.body).getByRole('list'))
    .getAllByRole('listitem')
    .map((item) => item.textContent);

describe('user conditions in the filter field', () => {
  it('offers a one-user field "is any of" and a many-user field "has any of" and "has all of"', async () => {
    const { user } = showFilter();

    await user.type(box(), 'rev');
    await user.click(screen.getByRole('option', { name: 'Reviewer' }));
    const one = screen.getByRole('listbox', { name: 'Conditions on Reviewer' });
    expect(
      within(one)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['is any of', 'is empty', 'has a value']);
    await user.keyboard('{Escape}');
    await user.clear(box());
    await user.type(box(), 'app');
    await user.click(screen.getByRole('option', { name: 'Approvers' }));
    const many = screen.getByRole('listbox', { name: 'Conditions on Approvers' });
    expect(
      within(many)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['has any of', 'has all of', 'is empty', 'has a value']);
  });

  it('searches teammates with deactivated ones too: "Me" first, deactivated greyed and marked', async () => {
    const { user } = showFilter();
    await walkTo(user, reviewer, 'is any of');

    // Each with their initials circle first.
    expect(await usersOffered(reviewer)).toEqual([
      'JMJane MüllerMe',
      'SHSara Hill',
      'TRTom Reed· Deactivated',
    ]);
    expect(asked.users).toEqual(['?deactivated=include']);
    const deactivated = screen.getByRole('option', { name: /Tom Reed/ });
    expect(within(deactivated).getByText('Tom Reed').className).toContain('text-ink-3');

    await user.type(screen.getByRole('combobox', { name: 'Find a teammate' }), 'to');

    await vi.waitFor(() => {
      expect(asked.users.at(-1)).toBe('?q=to&deactivated=include');
    });
    expect(await usersOffered(reviewer)).toEqual(['TRTom Reed· Deactivated']);
  });

  it('writes "Me" as me in the address, which the chip reads as "is me"', async () => {
    const { user, shown } = showFilter();
    await walkTo(user, reviewer, 'is any of');
    await usersOffered(reviewer);

    await user.click(screen.getByRole('option', { name: /Me$/ }));
    await user.click(screen.getByRole('button', { name: 'Add to filter' }));

    const address = router.pushed.at(-1) ?? '';
    expect(address).toBe(`/?field=${reviewer.id}:any:me`);
    act(() => {
      shown.rerender(showFilterAt(address));
    });
    expect(chipWords()).toEqual(['Reviewer is me']);
  });

  it('picks several users, naming them on the chip, a deactivated one with the deactivated look', async () => {
    const { user, shown } = showFilter();
    await walkTo(user, approvers, 'has all of');
    await usersOffered(approvers);

    await user.click(screen.getByRole('option', { name: 'Sara Hill' }));
    await user.click(screen.getByRole('option', { name: /Tom Reed/ }));
    expect(screen.getByRole('option', { name: 'Sara Hill' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    await user.click(screen.getByRole('button', { name: 'Add to filter' }));

    const address = router.pushed.at(-1) ?? '';
    expect(address).toBe(`/?field=${approvers.id}:all:${sara.id},${tom.id}`);
    act(() => {
      shown.rerender(showFilterAt(address));
    });
    expect(chipWords()).toEqual(['Approvers has Sara Hill and Tom Reed (deactivated)']);
    expect(screen.getByTitle('Deactivated').textContent).toBe('Tom Reed (deactivated)');
  });

  it('names users from the user list, so a rename shows at once', () => {
    render(showFilterAt(`/?field=${reviewer.id}:any:${sara.id}`, [{ ...sara, name: 'Sara Ng' }]));

    expect(chipWords()).toEqual(['Reviewer is Sara Ng']);
  });

  it('asks for someone before adding the condition', async () => {
    const { user } = showFilter();
    await walkTo(user, reviewer, 'is any of');
    await usersOffered(reviewer);

    await user.click(screen.getByRole('button', { name: 'Add to filter' }));

    expect(screen.getByRole('alert').textContent).toBe('Pick a teammate.');
    expect(router.pushed).toEqual([]);
  });

  it("changes a user chip's value with the same teammate search", async () => {
    const { user } = showFilter(`/?field=${reviewer.id}:any:${sara.id}`);

    await user.click(screen.getByRole('button', { name: 'Change the value of Reviewer' }));
    await usersOffered(reviewer);
    expect(screen.getByRole('option', { name: 'Sara Hill' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    await user.click(screen.getByRole('option', { name: 'Sara Hill' }));
    await user.click(screen.getByRole('option', { name: /Me$/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(router.pushed).toEqual([`/?field=${reviewer.id}:any:me`]);
  });

  it('picks with the keys: ↓ to a user, Enter picks, Esc goes back to the conditions', async () => {
    const { user } = showFilter();
    await walkTo(user, reviewer, 'is any of');
    await usersOffered(reviewer);

    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.getByRole('option', { name: 'Sara Hill' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    await user.keyboard('{Escape}');

    expect(screen.getByRole('listbox', { name: 'Conditions on Reviewer' })).toBeDefined();
  });

  it('opens the teammate search in a bottom sheet on a phone', async () => {
    fakeScreenWidth(true);
    const { user } = showFilter();
    await user.type(box(), 'rev');

    const sheet = screen.getByRole('dialog', { name: 'Filter' });
    await user.click(within(sheet).getByRole('option', { name: 'Reviewer' }));
    await user.click(within(sheet).getByRole('option', { name: 'is any of' }));
    await usersOffered(reviewer);
    await user.click(within(sheet).getByRole('option', { name: 'Sara Hill' }));
    await user.click(within(sheet).getByRole('button', { name: 'Add to filter' }));

    expect(router.pushed).toEqual([`/?field=${reviewer.id}:any:${sara.id}`]);
  });
});
