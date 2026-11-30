// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Field, OptionField } from '@/field-list';
import { readFilter } from '@/filter-address';
import type { paths } from '@/lib/api/schema.gen';
import { tagChipClasses } from '@/tag-colors';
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
const option = (n: number, name: string, color: 'blue' | 'green' | 'red' = 'blue') => ({
  id: id(n),
  name,
  color,
  documentCount: 1,
});
const invoiceKind = option(21, 'Invoice', 'green');
const receiptKind = option(22, 'Receipt', 'red');
const contractKind = option(23, 'Contract');
const kind: OptionField = {
  id: id(11),
  name: 'Kind',
  type: 'select',
  documentCount: 1,
  options: [invoiceKind, receiptKind, contractKind],
};
const finance = option(31, 'Finance', 'green');
const legal = option(32, 'Legal', 'red');
const teams: OptionField = {
  id: id(12),
  name: 'Teams',
  type: 'multi_select',
  documentCount: 1,
  options: [finance, legal],
};
const vendor: Field = { id: id(13), name: 'Vendor', type: 'text', documentCount: 1 };
const fields: Field[] = [kind, teams, vendor];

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
function showFilterAt(address: string, fieldList: readonly Field[] = fields) {
  window.history.replaceState(null, '', address);
  const params = new URL(address, 'http://x').searchParams;
  const { filter } = readFilter({ tag: params.getAll('tag'), field: params.getAll('field') });
  return (
    <FilterProvider chosen={[]} dropped={[]} conditions={filter.conditions} fields={fieldList}>
      <FilterField />
    </FilterProvider>
  );
}

function showFilter(address = '/', fieldList: readonly Field[] = fields) {
  const shown = render(showFilterAt(address, fieldList));
  return { user: userEvent.setup(), shown };
}

const box = () => screen.getByRole('combobox', { name: 'Filter by tag or field' });
const texts = (list: HTMLElement) =>
  within(list)
    .getAllByRole('option')
    .map((o) => o.textContent);
const checklist = (field: Field) =>
  screen.getByRole('listbox', { name: `Options for ${field.name}` });
const checked = (name: string) =>
  within(screen.getByRole('listbox', { name: /^Options for/ }))
    .getByRole('option', { name })
    .getAttribute('aria-checked');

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

describe('option conditions in the filter field', () => {
  it('offers select and multi-select fields, each with only its own conditions', async () => {
    const { user } = showFilter();

    await user.click(box());
    expect(texts(screen.getByRole('group', { name: 'Fields' }))).toEqual([
      'Kind',
      'Teams',
      'Vendor',
    ]);
    await user.click(screen.getByRole('option', { name: 'Kind' }));
    expect(texts(screen.getByRole('listbox', { name: 'Conditions on Kind' }))).toEqual([
      'is any of',
      'is empty',
      'has a value',
    ]);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('option', { name: 'Teams' }));
    expect(texts(screen.getByRole('listbox', { name: 'Conditions on Teams' }))).toEqual([
      'has any of',
      'has all of',
      'is empty',
      'has a value',
    ]);
  });

  it("lists a field's options as a checklist of chips in each option's color", async () => {
    const { user } = showFilter();
    await walkTo(user, kind, 'is any of');

    expect(texts(checklist(kind))).toEqual(['Invoice', 'Receipt', 'Contract']);
    expect(screen.getByTitle('Receipt').className).toContain(tagChipClasses.red);
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('adds the options picked, which the chip names: "Kind is Invoice or Receipt"', async () => {
    const { user, shown } = showFilter();
    await walkTo(user, kind, 'is any of');

    await user.click(screen.getByRole('option', { name: 'Invoice' }));
    await user.click(screen.getByRole('option', { name: 'Receipt' }));
    expect(checked('Invoice')).toBe('true');
    expect(checked('Contract')).toBe('false');
    await user.click(screen.getByRole('button', { name: 'Add to filter' }));

    const address = router.pushed.at(-1) ?? '';
    expect(address).toBe(`/?field=${kind.id}:any:${invoiceKind.id},${receiptKind.id}`);
    act(() => {
      shown.rerender(showFilterAt(address));
    });
    expect(chipWords()).toEqual(['Kind is Invoice or Receipt']);
  });

  it('adds "has all of" on a multi-select field: "Teams has Finance and Legal"', async () => {
    const { user, shown } = showFilter();
    await walkTo(user, teams, 'has all of');

    await user.click(screen.getByRole('option', { name: 'Finance' }));
    await user.click(screen.getByRole('option', { name: 'Legal' }));
    await user.click(screen.getByRole('button', { name: 'Add to filter' }));

    const address = router.pushed.at(-1) ?? '';
    expect(address).toBe(`/?field=${teams.id}:all:${finance.id},${legal.id}`);
    act(() => {
      shown.rerender(showFilterAt(address));
    });
    expect(chipWords()).toEqual(['Teams has Finance and Legal']);
  });

  it('asks for at least one option before adding the condition', async () => {
    const { user } = showFilter();
    await walkTo(user, teams, 'has any of');

    await user.click(screen.getByRole('button', { name: 'Add to filter' }));

    expect(screen.getByRole('alert').textContent).toBe('Pick an option.');
    expect(router.pushed).toEqual([]);
  });

  it('adds "is empty" and "has a value" without asking for options', async () => {
    const { user } = showFilter();
    await walkTo(user, kind, 'is empty');

    expect(screen.queryByRole('listbox', { name: 'Options for Kind' })).toBeNull();
    expect(router.pushed).toEqual([`/?field=${kind.id}:empty`]);
  });

  it('says so when a field has no options to pick', async () => {
    const { user } = showFilter('/', [{ ...kind, options: [] }]);
    await walkTo(user, kind, 'is any of');

    expect(screen.getByText('This field has no options yet.')).toBeDefined();
  });

  it('searches the options once there are more than 10', async () => {
    const many = Array.from({ length: 11 }, (_, n) => option(40 + n, `Option ${String(n + 1)}`));
    const { user } = showFilter('/', [{ ...kind, options: many }]);
    await walkTo(user, kind, 'is any of');

    expect(texts(checklist(kind))).toHaveLength(11);
    await user.type(screen.getByRole('combobox', { name: 'Find an option' }), '1');

    expect(texts(checklist(kind))).toEqual(['Option 1', 'Option 10', 'Option 11']);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(checked('Option 10')).toBe('true');
    await user.type(screen.getByRole('combobox', { name: 'Find an option' }), 'x');
    expect(screen.getByText('No matching options')).toBeDefined();
  });

  it('picks with the keys: ↓ to an option, Enter picks, Esc goes back to the conditions', async () => {
    const { user } = showFilter();
    await walkTo(user, kind, 'is any of');

    await user.keyboard('{ArrowDown}{Enter}');
    expect(checked('Receipt')).toBe('true');
    await user.keyboard('{Enter}');
    expect(checked('Receipt')).toBe('false');
    await user.keyboard('{Escape}');

    expect(screen.getByRole('listbox', { name: 'Conditions on Kind' })).toBeDefined();
  });

  it("changes an option chip's value with the same checklist, starting from what it picks", async () => {
    const { user } = showFilter(`/?field=${kind.id}:any:${invoiceKind.id}`);

    await user.click(screen.getByRole('button', { name: 'Change the value of Kind' }));
    expect(checked('Invoice')).toBe('true');
    await user.click(screen.getByRole('option', { name: 'Invoice' }));
    await user.click(screen.getByRole('option', { name: 'Contract' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(router.pushed).toEqual([`/?field=${kind.id}:any:${contractKind.id}`]);
  });

  it('keeps the options picked when "has any of" changes to "has all of"', async () => {
    const { user } = showFilter(`/?field=${teams.id}:any:${finance.id},${legal.id}`);

    await user.click(screen.getByRole('button', { name: 'Change the condition of Teams' }));
    await user.click(screen.getByRole('option', { name: 'has all of' }));

    expect(router.pushed).toEqual([`/?field=${teams.id}:all:${finance.id},${legal.id}`]);
  });

  it('names options from the field list, so a rename shows at once', () => {
    const renamed = { ...kind, options: [{ ...invoiceKind, name: 'Bill' }, receiptKind] };
    render(showFilterAt(`/?field=${kind.id}:any:${invoiceKind.id}`, [renamed]));

    expect(chipWords()).toEqual(['Kind is Bill']);
  });

  it('opens the checklist in a bottom sheet on a phone', async () => {
    fakeScreenWidth(true);
    const { user } = showFilter();
    await user.type(box(), 'kin');

    const sheet = screen.getByRole('dialog', { name: 'Filter' });
    await user.click(within(sheet).getByRole('option', { name: 'Kind' }));
    await user.click(within(sheet).getByRole('option', { name: 'is any of' }));
    await user.click(within(sheet).getByRole('option', { name: 'Contract' }));
    await user.click(within(sheet).getByRole('button', { name: 'Add to filter' }));

    expect(router.pushed).toEqual([`/?field=${kind.id}:any:${contractKind.id}`]);
  });
});
