// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Field } from '@/field-list';
import { readFilter } from '@/filter-address';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
import type { DocumentTag } from '@/tag-line';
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

const invoice: DocumentTag = {
  id: '0190a1b2-c3d4-7e5f-8a9b-0000000000a1',
  name: 'Invoice',
  color: 'green',
};
const vendorTag: DocumentTag = {
  id: '0190a1b2-c3d4-7e5f-8a9b-0000000000a2',
  name: 'Vendor paid',
  color: 'blue',
};

// The tag list answers the tags whose names hold what is typed.
vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const q = new URL(request.url).searchParams.get('q')?.toLowerCase() ?? '';
        const items = [invoice, vendorTag]
          .filter((tag) => tag.name.toLowerCase().includes(q))
          .map((tag) => ({ ...tag, documentCount: 1 }));
        return Promise.resolve(Response.json({ items, nextCursor: null }));
      },
    }),
}));

const id = (n: number) => `0190a1b2-c3d4-7e5f-8a9b-0000000000${String(n).padStart(2, '0')}`;
const vendor: Field = { id: id(11), name: 'Vendor', type: 'text', documentCount: 1 };
const amount: Field = { id: id(12), name: 'Amount', type: 'number', documentCount: 1 };
const owner: Field = {
  id: id(13),
  name: 'Owner',
  type: 'user',
  allowMultiple: false,
  documentCount: 0,
};
const fields: Field[] = [vendor, amount, owner];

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
function showFilterAt(address: string, tags: DocumentTag[] = [], fieldList = fields) {
  window.history.replaceState(null, '', address);
  const params = new URL(address, 'http://x').searchParams;
  const { filter } = readFilter({ tag: params.getAll('tag'), field: params.getAll('field') });
  return (
    <FilterProvider
      chosen={tags.filter((tag) => filter.tagIds.includes(tag.id))}
      dropped={[]}
      conditions={filter.conditions}
      fields={fieldList}
    >
      <FilterField />
    </FilterProvider>
  );
}

function showFilter(address = '/', tags: DocumentTag[] = [], fieldList = fields) {
  const shown = render(showFilterAt(address, tags, fieldList));
  return { user: userEvent.setup(), shown };
}

const box = () => screen.getByRole('combobox', { name: 'Filter by tag or field' });
const options = (name: string) =>
  within(screen.getByRole('group', { name }))
    .queryAllByRole('option')
    .map((o) => o.textContent);

describe('the filter field offering fields', () => {
  it('suggests fields and tags by name as you type', async () => {
    const { user } = showFilter();

    await user.type(box(), 've');

    expect(options('Fields')).toEqual(['Vendor']);
    expect(await screen.findByRole('option', { name: 'Vendor paid' })).toBeDefined();
  });
});

/** Picks `field` from the suggestions, then lists its conditions' names. */
async function pickField(user: ReturnType<typeof userEvent.setup>, field: Field) {
  await user.type(box(), field.name.slice(0, 3));
  await user.click(within(screen.getByRole('group', { name: 'Fields' })).getByRole('option'));
  const list = screen.getByRole('listbox', { name: `Conditions on ${field.name}` });
  return within(list)
    .getAllByRole('option')
    .map((option) => option.textContent);
}

describe('building a condition from a field', () => {
  it('walks a text field: its four conditions, then a text box, adding the condition', async () => {
    const { user } = showFilter();

    expect(await pickField(user, vendor)).toEqual(['is', 'contains', 'is empty', 'has a value']);
    await user.click(screen.getByRole('option', { name: 'contains' }));
    await user.type(screen.getByRole('textbox', { name: 'Value' }), 'Acme Co{Enter}');

    expect(router.pushed).toEqual([`/?field=${vendor.id}:contains:Acme%20Co`]);
  });

  it('walks a number field: its six conditions, then two number boxes for between', async () => {
    const { user } = showFilter();

    expect(await pickField(user, amount)).toEqual([
      'is',
      'less than',
      'more than',
      'between',
      'is empty',
      'has a value',
    ]);
    await user.click(screen.getByRole('option', { name: 'between' }));
    await user.type(screen.getByRole('textbox', { name: 'From' }), '5,000');
    await user.type(screen.getByRole('textbox', { name: 'To' }), '1,000');
    await user.click(screen.getByRole('button', { name: 'Add to filter' }));
    expect(screen.getByRole('alert').textContent).toBe('Put the smaller number first.');

    await user.clear(screen.getByRole('textbox', { name: 'From' }));
    await user.type(screen.getByRole('textbox', { name: 'From' }), 'abc');
    await user.click(screen.getByRole('button', { name: 'Add to filter' }));
    expect(screen.getByRole('alert').textContent).toBe('Must be a number.');

    await user.clear(screen.getByRole('textbox', { name: 'From' }));
    await user.type(screen.getByRole('textbox', { name: 'From' }), '500{Enter}');
    expect(router.pushed).toEqual([`/?field=${amount.id}:between:500,1000`]);
  });

  it('asks for a value before adding one that takes it', async () => {
    const { user } = showFilter();
    await pickField(user, amount);
    await user.click(screen.getByRole('option', { name: 'less than' }));

    await user.click(screen.getByRole('button', { name: 'Add to filter' }));

    expect(screen.getByRole('alert').textContent).toBe('Needs a value.');
    expect(router.pushed).toEqual([]);
  });

  it('adds "is empty" and "has a value" without asking for a value', async () => {
    const { user } = showFilter();
    await pickField(user, vendor);

    await user.click(screen.getByRole('option', { name: 'has a value' }));

    expect(screen.queryByRole('textbox', { name: 'Value' })).toBeNull();
    expect(router.pushed).toEqual([`/?field=${vendor.id}:filled`]);
  });

  it('offers every type of field, a field already in the filter too', async () => {
    const due: Field = { id: id(14), name: 'Due', type: 'date', documentCount: 0 };
    const { user } = showFilter(`/?field=${vendor.id}:empty`, [], [...fields, due]);

    await user.click(box());

    expect(options('Fields')).toEqual(['Vendor', 'Amount', 'Owner', 'Due']);
  });

  it('walks with the keys alone: ↓ to a field, Enter, ↓ to a condition, Enter, Esc to go back', async () => {
    const { user } = showFilter();
    await user.type(box(), 'amou');
    await screen.findByText('No matching tags');

    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.getByRole('listbox', { name: 'Conditions on Amount' })).toBeDefined();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.getByText('Amount less than')).toBeDefined();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('listbox', { name: 'Conditions on Amount' })).toBeDefined();
    await user.keyboard('{Escape}');

    expect(options('Fields')).toEqual(['Vendor', 'Amount', 'Owner']);
  });

  it('shows the new condition as a grey chip once the page is at its new address', async () => {
    const { user, shown } = showFilter(`/?tag=${invoice.id}`, [invoice]);
    await pickField(user, vendor);
    await user.click(screen.getByRole('option', { name: 'is' }));
    await user.type(screen.getByRole('textbox', { name: 'Value' }), 'Acme{Enter}');

    const address = router.pushed.at(-1) ?? '';
    expect(address).toBe(`/?tag=${invoice.id}&field=${vendor.id}:is:Acme`);
    act(() => {
      shown.rerender(showFilterAt(address, [invoice]));
    });

    const chips = within(box().closest('label') ?? document.body).getByRole('list');
    expect(
      within(chips)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Invoice', 'Vendor is Acme']);
  });
});

describe('the caps on a filter', () => {
  const others = [15, 16, 17, 18, 19].map((n): Field => ({
    id: id(n),
    name: `Other ${String(n)}`,
    type: 'text',
    documentCount: 0,
  }));
  const filled = (list: readonly Field[]) =>
    list.map((field) => `field=${field.id}:filled`).join('&');

  it('offers no more fields at 5 field conditions, saying so, while tags are still offered', async () => {
    const { user } = showFilter(`/?${filled(others)}`, [], [...fields, ...others]);

    await user.type(box(), 'v');

    expect(screen.queryByRole('group', { name: 'Fields' })).toBeNull();
    expect(screen.getByText('A filter can have at most 5 field conditions')).toBeDefined();
    expect(await screen.findByRole('option', { name: 'Vendor paid' })).toBeDefined();
  });

  it('offers neither at 10 tags and field conditions together, saying so', async () => {
    const tags = [1, 2, 3, 4, 5, 6].map((n): DocumentTag => ({
      id: id(50 + n),
      name: `Tag ${String(n)}`,
      color: 'gray',
    }));
    const tagQuery = tags.map((tag) => `tag=${tag.id}`).join('&');
    const { user } = showFilter(`/?${tagQuery}&${filled(others.slice(0, 4))}`, tags, [
      ...fields,
      ...others,
    ]);

    await user.click(box());

    expect(
      await screen.findAllByText('A filter can have at most 10 tags and field conditions together'),
    ).toHaveLength(1);
    expect(screen.queryByRole('group', { name: 'Fields' })).toBeNull();
    expect(screen.queryAllByRole('option')).toEqual([]);
  });
});

describe('the filter field on a phone', () => {
  it('opens its drop-down as a bottom sheet named "Filter"', async () => {
    fakeScreenWidth(true);
    const { user } = showFilter();

    await user.type(box(), 've');

    const sheet = screen.getByRole('dialog', { name: 'Filter' });
    expect(within(sheet).getByRole('option', { name: 'Vendor' })).toBeDefined();
    await user.click(within(sheet).getByRole('option', { name: 'Vendor' }));
    await user.click(within(sheet).getByRole('option', { name: 'contains' }));
    await user.type(within(sheet).getByRole('textbox', { name: 'Value' }), 'Acme{Enter}');

    expect(router.pushed).toEqual([`/?field=${vendor.id}:contains:Acme`]);
  });
});
