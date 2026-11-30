// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Field } from '@/field-list';
import { readFilter } from '@/filter-address';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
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

// The tag list answers no tags.
vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: () => Promise.resolve(Response.json({ items: [], nextCursor: null })),
    }),
}));

const id = (n: number) => `0190a1b2-c3d4-7e5f-8a9b-0000000000${String(n).padStart(2, '0')}`;
const due: Field = { id: id(11), name: 'Due Date', type: 'date', documentCount: 1 };
const signed: Field = { id: id(12), name: 'Signed At', type: 'date_time', documentCount: 1 };
const paid: Field = { id: id(13), name: 'Paid', type: 'yes_no', documentCount: 1 };
const site: Field = { id: id(14), name: 'Website', type: 'link', documentCount: 1 };
const fields: Field[] = [due, signed, paid, site];

beforeEach(() => {
  fakeScreenWidth(false);
  router.pushed = [];
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The filter field on the page at `address`, its filter read from the address as the page does. */
function showFilterAt(address: string) {
  window.history.replaceState(null, '', address);
  const params = new URL(address, 'http://x').searchParams;
  const { filter } = readFilter({ tag: params.getAll('tag'), field: params.getAll('field') });
  return (
    <FilterProvider chosen={[]} dropped={[]} conditions={filter.conditions} fields={fields}>
      <FilterField />
    </FilterProvider>
  );
}

function showFilter(address = '/') {
  const shown = render(showFilterAt(address));
  return { user: userEvent.setup(), shown };
}

const box = () => screen.getByRole('combobox', { name: 'Filter by tag or field' });
const conditionsOf = (field: Field) =>
  within(screen.getByRole('listbox', { name: `Conditions on ${field.name}` }))
    .getAllByRole('option')
    .map((o) => o.textContent);

/** Picks `field` from the suggestions, then (if given) its condition `condition`. */
async function walkTo(user: ReturnType<typeof userEvent.setup>, field: Field, condition?: string) {
  await user.type(box(), field.name.slice(0, 4));
  await user.click(within(screen.getByRole('group', { name: 'Fields' })).getByRole('option'));
  if (condition) await user.click(screen.getByRole('option', { name: condition }));
}

/** Types `day` (`2026-10-31`) into the calendar's box and picks it with Enter. */
async function typeDay(user: ReturnType<typeof userEvent.setup>, day: string) {
  const typed = screen.getByRole('textbox', { name: 'Type a date' });
  await user.clear(typed);
  await user.type(typed, `${day}{Enter}`);
}

/** The words on the filter's chips. */
const chipWords = () =>
  within(within(box().closest('label') ?? document.body).getByRole('list'))
    .getAllByRole('listitem')
    .map((item) => item.textContent);

describe('date, date and time, yes/no and link conditions in the filter field', () => {
  it('offers a date field on, before, after and between, and the same for a date and time', async () => {
    const { user } = showFilter();

    await walkTo(user, due);
    const dayConditions = ['on', 'before', 'after', 'between', 'is empty', 'has a value'];
    expect(conditionsOf(due)).toEqual(dayConditions);
    await user.keyboard('{Escape}');
    await user.clear(box());
    await walkTo(user, signed);
    expect(conditionsOf(signed)).toEqual(dayConditions);
  });

  it('picks one day in the calendar and adds it, which the chip reads in plain words', async () => {
    const { user, shown } = showFilter();
    await walkTo(user, due, 'before');

    expect(screen.getByRole('grid')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add to filter' }));
    expect(screen.getByRole('alert').textContent).toBe('Pick a day.');
    await typeDay(user, '2026-10-31');
    await user.click(screen.getByRole('button', { name: 'Add to filter' }));

    const address = router.pushed.at(-1) ?? '';
    expect(address).toBe(`/?field=${due.id}:before:2026-10-31`);
    act(() => {
      shown.rerender(showFilterAt(address));
    });
    expect(chipWords()).toEqual(['Due Date before Oct 31, 2026']);
  });

  it('picks two days for between, From then To, refusing them the wrong way round', async () => {
    const { user } = showFilter();
    await walkTo(user, signed, 'between');

    expect(screen.getByText(/^Days in /u)).toBeDefined();
    await typeDay(user, '2026-10-31');
    expect(screen.getByRole('button', { name: /^To(?!day)/u }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    await typeDay(user, '2026-10-01');
    expect(screen.getByRole('button', { name: /^From/u }).textContent).toBe('FromOct 31, 2026');
    await user.click(screen.getByRole('button', { name: 'Add to filter' }));
    expect(screen.getByRole('alert').textContent).toBe('Put the earlier day first.');

    await user.click(screen.getByRole('button', { name: /^From/u }));
    await typeDay(user, '2026-09-30');
    await user.click(screen.getByRole('button', { name: 'Add to filter' }));

    expect(router.pushed).toEqual([`/?field=${signed.id}:between:2026-09-30,2026-10-01`]);
  });

  it("changes a date chip's value in the calendar, starting from its day", async () => {
    const { user } = showFilter(`/?field=${due.id}:on:2026-10-31`);

    await user.click(screen.getByRole('button', { name: 'Change the value of Due Date' }));
    expect(
      within(screen.getByRole('gridcell', { selected: true })).getByRole('button').textContent,
    ).toBe('31');
    await typeDay(user, '2026-11-02');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(router.pushed).toEqual([`/?field=${due.id}:on:2026-11-02`]);
  });

  it('keeps the day as the first end when on changes to between, asking for the second', async () => {
    const { user } = showFilter(`/?field=${due.id}:on:2026-10-31`);

    await user.click(screen.getByRole('button', { name: 'Change the condition of Due Date' }));
    await user.click(screen.getByRole('option', { name: 'between' }));
    expect(screen.getByRole('button', { name: /^From/u }).textContent).toBe('FromOct 31, 2026');
    await user.click(screen.getByRole('button', { name: /^To(?!day)/u }));
    await typeDay(user, '2026-11-30');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(router.pushed).toEqual([`/?field=${due.id}:between:2026-10-31,2026-11-30`]);
  });

  it('offers a yes/no field is yes, is no and is not set, each added at once', async () => {
    const { user, shown } = showFilter();
    await walkTo(user, paid);

    expect(conditionsOf(paid)).toEqual(['is yes', 'is no', 'is not set']);
    await user.click(screen.getByRole('option', { name: 'is no' }));

    const address = router.pushed.at(-1) ?? '';
    expect(address).toBe(`/?field=${paid.id}:is:no`);
    act(() => {
      shown.rerender(showFilterAt(address));
    });
    expect(chipWords()).toEqual(['Paid is no']);
  });

  it('changes a yes/no chip from is no to is not set', async () => {
    const { user } = showFilter(`/?field=${paid.id}:is:no`);

    await user.click(screen.getByRole('button', { name: 'Change the condition of Paid' }));
    expect(
      within(screen.getByRole('listbox', { name: 'Conditions on Paid' }))
        .getByRole('option', { name: 'is no' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    await user.click(screen.getByRole('option', { name: 'is not set' }));

    expect(router.pushed).toEqual([`/?field=${paid.id}:empty`]);
  });

  it('offers a link field is and contains with a text box, taking any part of an address', async () => {
    const { user } = showFilter();
    await walkTo(user, site);

    expect(conditionsOf(site)).toEqual(['is', 'contains', 'is empty', 'has a value']);
    await user.click(screen.getByRole('option', { name: 'contains' }));
    await user.type(screen.getByRole('textbox', { name: 'Value' }), ' acme {Enter}');

    expect(router.pushed).toEqual([`/?field=${site.id}:contains:acme`]);
  });

  it('takes a link is as the whole address it is saved as: acme.com/docs is https://acme.com/docs', async () => {
    const { user } = showFilter();
    await walkTo(user, site, 'is');
    await user.type(screen.getByRole('textbox', { name: 'Value' }), ' acme.com/docs {Enter}');

    expect(router.pushed).toEqual([`/?field=${site.id}:is:https:%2F%2Facme.com%2Fdocs`]);
  });
});
