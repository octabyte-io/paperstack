// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Field } from '@/field-list';
import type { FieldCondition } from '@/filter-address';
import type { BadIds, DroppedPart } from '@/filter-drop';
import type { DocumentTag } from '@/tag-line';
import { FilterChips, FilterNote, FilterProvider, useDocumentFilter } from './document-filter';

/** Each address the page was sent to in place of the current one. */
const router = vi.hoisted(() => ({ replaced: [] as string[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: () => undefined,
    replace: (address: string) => router.replaced.push(address),
  }),
}));

const id = (end: string) => `0190a1b2-c3d4-7e5f-8a9b-0000000000${end}`;
const invoice: DocumentTag = { id: id('a1'), name: 'Invoice', color: 'green' };
const option = (optionId: string, name: string) =>
  ({ id: optionId, name, color: 'blue', documentCount: 1 }) as const;
const finance = option(id('c1'), 'Finance');
const legal = option(id('c2'), 'Legal');
const vendor: Field = { id: id('f1'), name: 'Vendor', type: 'text', documentCount: 1 };
const department = (...options: (typeof finance)[]): Field => ({
  id: id('f2'),
  name: 'Department',
  type: 'select',
  documentCount: 1,
  options,
});

const vendorFilled: FieldCondition = { fieldId: vendor.id, condition: 'filled', value: undefined };
const departmentIs = (...ids: string[]): FieldCondition => ({
  fieldId: id('f2'),
  condition: 'any',
  value: ids.join(','),
});

/** A button per answer in `answers`, handing it to the filter as the list does on a `404` while scrolling. */
function ListAsking({ answers }: { answers: readonly BadIds[] }) {
  const { dropMissing } = useDocumentFilter();
  return answers.map((bad) => (
    <button
      key={bad.ids.join()}
      type="button"
      onClick={() => {
        dropMissing(bad);
      }}
    >
      {`${bad.kind} not found`}
    </button>
  ));
}

/** The documents page's filter as the server loaded it. */
const page = (props: {
  conditions: FieldCondition[];
  fields: Field[];
  dropped?: DroppedPart[];
  chosen?: DocumentTag[];
  answers?: BadIds[];
}) => (
  <FilterProvider
    chosen={props.chosen ?? [invoice]}
    conditions={props.conditions}
    fields={props.fields}
    dropped={props.dropped ?? []}
  >
    <FilterNote />
    <FilterChips />
    <ListAsking answers={props.answers ?? []} />
  </FilterProvider>
);

const chips = () =>
  Array.from(
    screen.getByRole('list', { name: 'Filtered by' }).querySelectorAll('li'),
    (chip) => chip.textContent,
  );
const note = () => screen.getByRole('status').textContent;

beforeEach(() => {
  router.replaced = [];
});

afterEach(cleanup);

describe('dropping what a filter link names that is gone', () => {
  it('rewrites the address without the parts the server dropped, keeping the other chips and tags', () => {
    window.history.replaceState(
      null,
      '',
      `/?tag=${invoice.id}&field=${id('f9')}:empty&field=${vendor.id}:filled`,
    );

    render(
      page({
        conditions: [vendorFilled],
        fields: [vendor],
        dropped: [{ kind: 'field', id: id('f9') }],
      }),
    );

    expect(window.location.pathname + window.location.search).toBe(
      `/?tag=${invoice.id}&field=${vendor.id}:filled`,
    );
    expect(note()).toContain('A field in this link no longer exists');
    expect(chips()).toEqual(['Invoice', 'Vendor has a value']);
  });

  it('names what the page saw before it went, and combines the rounds into one note', () => {
    window.history.replaceState(
      null,
      '',
      `/?tag=${invoice.id}&field=${vendor.id}:filled&field=${id('f2')}:any:${finance.id},${legal.id}`,
    );
    const shown = render(
      page({
        conditions: [vendorFilled, departmentIs(finance.id, legal.id)],
        fields: [vendor, department(finance, legal)],
        answers: [{ kind: 'option', ids: [finance.id] }],
      }),
    );

    // Scrolling on, the api says "Finance" was removed.
    act(() => {
      screen.getByRole('button', { name: 'option not found' }).click();
    });

    expect(router.replaced).toEqual([
      `/?tag=${invoice.id}&field=${vendor.id}:filled&field=${id('f2')}:any:${legal.id}`,
    ]);
    expect(note()).toContain("The option 'Finance' was removed from Department");

    // Asking again, the server finds Vendor deleted too and drops it.
    shown.rerender(
      page({
        conditions: [departmentIs(legal.id)],
        fields: [department(legal)],
        dropped: [{ kind: 'field', id: vendor.id }],
      }),
    );

    expect(note()).toContain(
      "The field 'Vendor' no longer exists; the option 'Finance' was removed from Department",
    );
    expect(chips()).toEqual(['Invoice', 'Department is Legal']);
  });

  it('drops a condition whose last option is gone, and nothing for ids it does not hold', () => {
    window.history.replaceState(null, '', `/?field=${id('f2')}:any:${finance.id}`);
    render(
      page({
        conditions: [departmentIs(finance.id)],
        fields: [department(finance)],
        chosen: [],
        answers: [
          { kind: 'user', ids: [id('e9')] },
          { kind: 'option', ids: [finance.id] },
        ],
      }),
    );

    act(() => {
      screen.getByRole('button', { name: 'user not found' }).click();
    });
    act(() => {
      screen.getByRole('button', { name: 'option not found' }).click();
    });

    expect(router.replaced).toEqual(['/']);
    expect(note()).toContain("The option 'Finance' was removed from Department");
  });
});
