// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Document } from '@/document-list';
import type { Field } from '@/field-list';
import type { FieldCondition } from '@/filter-address';
import type { paths } from '@/lib/api/schema.gen';
import type { DocumentTag } from '@/tag-line';
import { FilterProvider } from './document-filter';
import { DocumentRow } from './document-row';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

// A row asks the api nothing: every call fails, so a pill can only come from the row's own values.
vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: () => Promise.resolve(new Response(null, { status: 500 })),
    }),
}));

const id = (n: number) => `0190a1b2-c3d4-7e5f-8a9b-0000000000${String(n).padStart(2, '0')}`;
const vendor: Field = { id: id(11), name: 'Vendor', type: 'text', documentCount: 1 };
const amount: Field = { id: id(12), name: 'Amount', type: 'number', documentCount: 1 };
const due: Field = { id: id(13), name: 'Due Date', type: 'date', documentCount: 1 };
const signed: Field = { id: id(18), name: 'Signed At', type: 'date_time', documentCount: 1 };
const department: Field = {
  id: id(14),
  name: 'Department',
  type: 'select',
  documentCount: 1,
  options: [{ id: id(41), name: 'Finance', color: 'green', documentCount: 1 }],
};
const reviewer: Field = {
  id: id(15),
  name: 'Reviewer',
  type: 'user',
  allowMultiple: true,
  documentCount: 1,
};
const paid: Field = { id: id(16), name: 'Paid', type: 'yes_no', documentCount: 1 };
const regions: Field = {
  id: id(17),
  name: 'Regions',
  type: 'multi_select',
  documentCount: 1,
  options: [
    { id: id(42), name: 'EU', color: 'blue', documentCount: 1 },
    { id: id(43), name: 'US', color: 'red', documentCount: 1 },
  ],
};
const fields: Field[] = [vendor, amount, due, signed, department, reviewer, paid, regions];

const sara = { id: id(21), name: 'Sara Hill', deactivated: false };
const omar = { id: id(22), name: 'Omar Gone', deactivated: true };
const invoiceTag: DocumentTag = { id: id(31), name: 'Invoice', color: 'blue' };

const invoice: Document = {
  id: id(1),
  title: 'March invoice',
  fileName: 'march-invoice.pdf',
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
  tags: [invoiceTag],
  folder: null,
  values: [
    { fieldId: vendor.id, value: 'Acme' },
    { fieldId: amount.id, value: '1234.50' },
    { fieldId: due.id, value: '2026-10-31' },
    { fieldId: signed.id, value: '2026-03-12T08:30:00.000Z' },
    { fieldId: department.id, value: id(41) },
    { fieldId: reviewer.id, value: [sara, omar] },
    { fieldId: paid.id, value: false },
    { fieldId: regions.id, value: [id(42), id(43)] },
  ],
};

const filled = (field: Field): FieldCondition => ({
  fieldId: field.id,
  condition: 'filled',
  value: undefined,
});

/** The row of `document` in a list filtered by `conditions` (and `tags`). */
function rowIn(conditions: FieldCondition[], tags: DocumentTag[] = [], document = invoice) {
  return (
    <FilterProvider chosen={tags} dropped={[]} conditions={conditions} fields={fields}>
      <DocumentRow document={document} onOpen={() => undefined} />
    </FilterProvider>
  );
}

/** The value pills on the row, each as its text (a person's initials circle, then their name). */
const pills = () =>
  (screen.queryByRole('list', { name: 'Filtered field values' })
    ? within(screen.getByRole('list', { name: 'Filtered field values' })).getAllByRole('listitem')
    : []
  ).map((pill) => pill.textContent);

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  // The row's tags line measures its room; jsdom lays nothing out.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
});

const startingZone = process.env.TZ;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  process.env.TZ = startingZone;
});

describe('value pills on a filtered row', () => {
  it('shows a pill per filtered field with its value as the details panel shows it, in filter order', () => {
    render(rowIn([filled(amount), filled(vendor), filled(due)]));
    expect(pills()).toEqual(['Amount1,234.50', 'VendorAcme', 'Due DateOct 31, 2026']);
  });

  it('shows a date and time value in the viewer’s own time zone', () => {
    process.env.TZ = 'America/New_York';
    render(rowIn([filled(signed)]));
    expect(pills()).toEqual(['Signed AtMar 12, 2026, 4:30 AM']);
  });

  it('shows a select value as its option chip and a user value as its users, deactivated ones greyed and marked', () => {
    render(rowIn([filled(department), filled(reviewer)]));
    expect(pills()).toEqual(['DepartmentFinance', 'ReviewerSHSara HillOGOmar Gone']);
    const list = screen.getByRole('list', { name: 'Filtered field values' });
    expect(within(list).getByTitle('Finance').className).toContain('green');
    expect(within(list).getByText('Omar Gone').className).toContain('text-ink-3');
    expect(within(list).getByTitle('Deactivated')).toBeTruthy();
  });

  it('shows a yes/no answer of No as "No", a kept answer', () => {
    render(rowIn([filled(paid)]));
    expect(pills()).toEqual(['PaidNo']);
  });

  it("shows a multi-select value as its options' chips", () => {
    render(rowIn([filled(regions)]));
    expect(pills()).toEqual(['RegionsEUUS']);
  });

  it('shows no pill for a filtered field the document has no value for', () => {
    const bare: Document = { ...invoice, values: [{ fieldId: vendor.id, value: 'Acme' }] };
    const empty: FieldCondition = { fieldId: amount.id, condition: 'empty', value: undefined };
    render(rowIn([empty, filled(vendor)], [], bare));
    expect(pills()).toEqual(['VendorAcme']);
  });

  it('follows the filter as conditions are added and removed', () => {
    const { rerender } = render(rowIn([filled(vendor)]));
    expect(pills()).toEqual(['VendorAcme']);
    rerender(rowIn([filled(vendor), filled(amount)]));
    expect(pills()).toEqual(['VendorAcme', 'Amount1,234.50']);
    rerender(rowIn([filled(amount)]));
    expect(pills()).toEqual(['Amount1,234.50']);
    rerender(rowIn([]));
    expect(pills()).toEqual([]);
  });

  it('shows no pills when only tags are filtered', () => {
    render(rowIn([], [invoiceTag]));
    expect(screen.getByText('March invoice')).toBeTruthy();
    expect(pills()).toEqual([]);
  });
});

describe('the version pill', () => {
  it('shows "vN" next to the title of a document with two or more versions', () => {
    render(rowIn([], [], { ...invoice, versionNumber: 2 }));
    expect(screen.getByTitle('Version 2').textContent).toBe('v2');
  });

  it('shows no version pill on a document with a single version', () => {
    render(rowIn([]));
    expect(screen.queryByText(/^v\d+$/)).toBeNull();
  });
});
