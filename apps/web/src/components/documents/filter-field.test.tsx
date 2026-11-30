// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Field } from '@/field-list';
import type { FieldCondition } from '@/filter-address';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
import type { DocumentTag } from '@/tag-line';
import { FilterProvider, NoMatches, useDocumentFilter } from './document-filter';
import { FilterField } from './filter-field';
import { useDocumentSelection } from './use-document-selection';

/** Where the filter went: each address the page was sent to. */
const router = vi.hoisted(() => ({ pushed: [] as string[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (address: string) => router.pushed.push(address),
    replace: () => undefined,
  }),
}));

// The tag list the field suggests from has no tags.
vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: () => Promise.resolve(Response.json({ items: [], nextCursor: null })),
    }),
}));

const vendorId = '0190a1b2-c3d4-7e5f-8a9b-0000000000f1';
const amountId = '0190a1b2-c3d4-7e5f-8a9b-0000000000f2';
const invoiceId = '0190a1b2-c3d4-7e5f-8a9b-0000000000a1';

const fields: Field[] = [
  { id: vendorId, name: 'Vendor', type: 'text', documentCount: 1 },
  { id: amountId, name: 'Amount', type: 'number', documentCount: 1 },
];
const invoice: DocumentTag = { id: invoiceId, name: 'Invoice', color: 'green' };
const vendorEmpty: FieldCondition = { fieldId: vendorId, condition: 'empty', value: undefined };
const amountBetween: FieldCondition = {
  fieldId: amountId,
  condition: 'between',
  value: '1000,5000',
};

beforeEach(() => {
  fakeScreenWidth(false);
  router.pushed = [];
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Two selectable rows under the filter, as the documents list selects them. */
function Rows() {
  const { changes } = useDocumentFilter();
  const selection = useDocumentSelection(['d1', 'd2'], changes);
  return (
    <button
      type="button"
      onClick={() => {
        selection.toggle('d1');
      }}
    >
      {`${String(selection.selected.size)} selected`}
    </button>
  );
}

/** The filter field and rows under a filter of `chosen` tags and `conditions`. */
function showFilter(chosen: DocumentTag[], conditions: FieldCondition[], fieldList = fields) {
  render(
    <FilterProvider chosen={chosen} dropped={[]} conditions={conditions} fields={fieldList}>
      {/* The page's content card, which clips what overflows it. */}
      <div data-testid="card" className="overflow-clip">
        <FilterField />
      </div>
      <Rows />
      <NoMatches />
    </FilterProvider>,
  );
  return userEvent.setup();
}

const field = () => screen.getByRole('combobox', { name: 'Filter by tag or field' });
const chips = () => within(field().closest('label') ?? document.body).getByRole('list');

describe('the filter field with field conditions', () => {
  it('shows each condition as a grey chip in plain words after the tag chips', () => {
    showFilter([invoice], [amountBetween, vendorEmpty]);

    expect(
      within(chips())
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Invoice', 'Amount between 1,000 and 5,000', 'Vendor is empty']);
    expect(chips().querySelectorAll('[data-field-chip]')).toHaveLength(2);
    expect(field()).toHaveProperty('placeholder', 'Add a tag or field…');
  });

  it('names a field as the field list names it now', () => {
    showFilter([], [vendorEmpty], [{ ...fields[0], name: 'Supplier' } as Field]);

    expect(chips().textContent).toBe('Supplier is empty');
  });

  it('takes a condition out with its ×, keeping the tags and other conditions', async () => {
    const user = showFilter([invoice], [amountBetween, vendorEmpty]);

    await user.click(
      within(chips()).getByRole('button', {
        name: 'Remove Amount between 1,000 and 5,000 from the filter',
      }),
    );

    expect(router.pushed).toEqual([`/?tag=${invoiceId}&field=${vendorId}:empty`]);
  });

  it('takes the last chip out with Backspace in the empty field, a condition before a tag', async () => {
    const user = showFilter([invoice], [amountBetween]);

    await user.click(field());
    await user.keyboard('{Backspace}');

    expect(router.pushed).toEqual([`/?tag=${invoiceId}`]);
  });

  it('empties tags and conditions together with the clear-all ×', async () => {
    window.history.replaceState(null, '', `/?tag=${invoiceId}&field=${vendorId}:empty`);
    const user = showFilter([invoice], [vendorEmpty]);

    await user.click(screen.getByRole('button', { name: 'Clear the filter' }));

    expect(router.pushed).toEqual(['/']);
  });

  it('clears the selection on any change of the filter', async () => {
    const user = showFilter([invoice], [vendorEmpty]);
    await user.click(screen.getByRole('button', { name: '0 selected' }));
    expect(screen.getByRole('button', { name: '1 selected' })).toBeDefined();

    await user.click(
      within(chips()).getByRole('button', { name: 'Remove Vendor is empty from the filter' }),
    );

    expect(screen.getByRole('button', { name: '0 selected' })).toBeDefined();
  });
});

describe('the filter field’s drop-down on a desktop', () => {
  it('floats over the page, so the page’s card never cuts it off', async () => {
    const user = showFilter([], []);
    await user.click(field());

    const dropDown = screen.getByRole('listbox', { name: 'Tags and fields' });
    expect(screen.getByTestId('card').contains(dropDown)).toBe(false);
  });

  it('sits right under the field, as wide as it', async () => {
    const user = showFilter([], []);
    const frame = field().closest('label')?.parentElement;
    vi.spyOn(frame as HTMLElement, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(240, 100, 600, 36),
    );
    await user.click(field());

    const menu = screen.getByRole('listbox', { name: 'Tags and fields' }).parentElement;
    expect(menu?.style.position).toBe('fixed');
    expect(menu?.style.top).toBe('142px');
    expect(menu?.style.left).toBe('240px');
    expect(menu?.style.width).toBe('600px');
  });
});

describe('a filtered list with no matches', () => {
  it('says "No documents match these filters" with Clear filters once a condition is on', async () => {
    const user = showFilter([invoice], [vendorEmpty]);

    expect(screen.getByText('No documents match these filters')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));

    expect(router.pushed).toEqual(['/']);
  });

  it('keeps "No documents have all these tags" for tags alone', () => {
    showFilter([invoice], []);

    expect(screen.getByText('No documents have all these tags')).toBeDefined();
    expect(screen.getByText('Clear the filter', { selector: 'button' })).toBeDefined();
  });
});

const vendorIs: FieldCondition = { fieldId: vendorId, condition: 'is', value: 'Acme' };
const amountLess: FieldCondition = { fieldId: amountId, condition: 'lt', value: '1000' };

describe('editing a field chip one part at a time', () => {
  it('changes only the condition, keeping the value that still fits', async () => {
    const user = showFilter([invoice], [vendorIs, amountLess]);

    await user.click(
      within(chips()).getByRole('button', { name: 'Change the condition of Vendor' }),
    );
    const menu = screen.getByRole('listbox', { name: 'Conditions on Vendor' });
    await user.click(within(menu).getByRole('option', { name: 'contains' }));

    expect(router.pushed).toEqual([
      `/?tag=${invoiceId}&field=${vendorId}:contains:Acme&field=${amountId}:lt:1000`,
    ]);
  });
});

describe('editing a field chip one part at a time, more', () => {
  const conditionMenu = (name: string) =>
    screen.getByRole('listbox', { name: `Conditions on ${name}` });

  it('drops the value when the condition changes to "is empty"', async () => {
    const user = showFilter([], [vendorIs]);

    await user.click(screen.getByRole('button', { name: 'Change the condition of Vendor' }));
    expect(
      within(conditionMenu('Vendor'))
        .getByRole('option', { name: 'is' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    await user.click(within(conditionMenu('Vendor')).getByRole('option', { name: 'is empty' }));

    expect(router.pushed).toEqual([`/?field=${vendorId}:empty`]);
  });

  it('asks for the second end when the condition changes to between', async () => {
    const user = showFilter([], [amountLess]);

    await user.click(screen.getByRole('button', { name: 'Change the condition of Amount' }));
    await user.click(within(conditionMenu('Amount')).getByRole('option', { name: 'between' }));

    expect(router.pushed).toEqual([]);
    expect(screen.getByRole('textbox', { name: 'From' })).toHaveProperty('value', '1000');
    await user.type(screen.getByRole('textbox', { name: 'To' }), '5000');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(router.pushed).toEqual([`/?field=${amountId}:between:1000,5000`]);
  });

  it('changes only the value, keeping the condition and the chip in its place', async () => {
    const user = showFilter([invoice], [amountBetween, vendorIs]);

    await user.click(screen.getByRole('button', { name: 'Change the value of Amount' }));
    expect(screen.getByRole('textbox', { name: 'From' })).toHaveProperty('value', '1000');
    expect(screen.getByRole('textbox', { name: 'To' })).toHaveProperty('value', '5000');
    await user.clear(screen.getByRole('textbox', { name: 'To' }));
    await user.type(screen.getByRole('textbox', { name: 'To' }), '2,500{Enter}');

    expect(router.pushed).toEqual([
      `/?tag=${invoiceId}&field=${amountId}:between:1000,2500&field=${vendorId}:is:Acme`,
    ]);
  });

  it('opens the chip of a field already in the filter when it is picked from the drop-down', async () => {
    const user = showFilter([], [vendorIs]);

    await user.type(field(), 'ven');
    await user.click(within(screen.getByRole('group', { name: 'Fields' })).getByRole('option'));
    await user.click(within(conditionMenu('Vendor')).getByRole('option', { name: 'contains' }));

    expect(router.pushed).toEqual([`/?field=${vendorId}:contains:Acme`]);
  });

  it('closes a chip menu with Esc, changing nothing', async () => {
    const user = showFilter([], [vendorIs]);

    await user.click(screen.getByRole('button', { name: 'Change the condition of Vendor' }));
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('listbox', { name: 'Conditions on Vendor' })).toBeNull();
    expect(router.pushed).toEqual([]);
  });

  it('clears the selection when a chip changes', async () => {
    const user = showFilter([], [vendorIs]);
    await user.click(screen.getByRole('button', { name: '0 selected' }));

    await user.click(screen.getByRole('button', { name: 'Change the value of Vendor' }));
    await user.clear(screen.getByRole('textbox', { name: 'Value' }));
    await user.type(screen.getByRole('textbox', { name: 'Value' }), 'Beta{Enter}');

    expect(router.pushed).toEqual([`/?field=${vendorId}:is:Beta`]);
    expect(screen.getByRole('button', { name: '0 selected' })).toBeDefined();
  });

  it('opens chip menus as bottom sheets on a phone', async () => {
    fakeScreenWidth(true);
    const user = showFilter([], [vendorIs]);

    await user.click(screen.getByRole('button', { name: 'Change the condition of Vendor' }));
    const sheet = screen.getByRole('dialog', { name: 'Change Vendor' });
    await user.click(within(sheet).getByRole('option', { name: 'contains' }));
    expect(router.pushed).toEqual([`/?field=${vendorId}:contains:Acme`]);

    await user.click(screen.getByRole('button', { name: 'Change the value of Vendor' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Change Vendor' })).getByRole('textbox', {
        name: 'Value',
      }),
    ).toHaveProperty('value', 'Acme');
  });
});
