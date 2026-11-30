// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Field } from '@/field-list';
import type { FieldCondition } from '@/filter-address';
import type { DocumentTag } from '@/tag-line';
import type { ListedUser } from '@/user-list';
import { FilterProvider } from './document-filter';
import { OpenInSearch } from './open-in-search';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

const vendorId = '0190a1b2-c3d4-7e5f-8a9b-0000000000f1';
const reviewerId = '0190a1b2-c3d4-7e5f-8a9b-0000000000f2';
const saraId = '0190a1b2-c3d4-7e5f-8a9b-0000000000b1';

const fields: Field[] = [
  { id: vendorId, name: 'Vendor', type: 'text', documentCount: 1 },
  { id: reviewerId, name: 'Reviewer', type: 'user', allowMultiple: false, documentCount: 1 },
];
const users: ListedUser[] = [
  { id: saraId, name: 'Sara Khan', email: 'sara@example.com', deactivated: false },
];
const invoice: DocumentTag = { id: 't1', name: 'Tax year', color: 'green' };

afterEach(() => {
  cleanup();
});

function show(chosen: DocumentTag[], conditions: FieldCondition[]) {
  render(
    <FilterProvider
      chosen={chosen}
      dropped={[]}
      conditions={conditions}
      fields={fields}
      users={users}
    >
      <OpenInSearch />
    </FilterProvider>,
  );
}

const link = () => screen.queryByRole('link', { name: 'Open in search (all folders)' });

describe('the Documents page’s "Open in search" link', () => {
  it('is not there while the filter is empty', () => {
    show([], []);

    expect(link()).toBeNull();
  });

  it('opens the filter’s tag as search words', () => {
    show([invoice], []);

    expect(link()?.getAttribute('href')).toBe('/search?q=tag%3A%22Tax%20year%22');
  });

  it('opens the filter’s field conditions as search words, by names', () => {
    show([], [{ fieldId: reviewerId, condition: 'is', value: saraId }]);

    expect(link()?.getAttribute('href')).toBe(
      `/search?q=${encodeURIComponent('Reviewer:sara@example.com')}`,
    );
  });

  it('opens tags and field conditions together, tags first', () => {
    show([invoice], [{ fieldId: vendorId, condition: 'contains', value: 'Acme' }]);

    expect(link()?.getAttribute('href')).toBe(
      `/search?q=${encodeURIComponent('tag:"Tax year" Vendor:Acme')}`,
    );
  });

  it.each([
    [
      'a field',
      { fieldId: '0190a1b2-c3d4-7e5f-8a9b-0000000000f9', condition: 'filled', value: undefined },
    ],
    [
      'a user',
      { fieldId: reviewerId, condition: 'is', value: '0190a1b2-c3d4-7e5f-8a9b-0000000000b9' },
    ],
  ] as const)(
    'says so instead of linking when a condition names %s the page doesn’t know',
    (_, gone) => {
      show([invoice], [gone]);

      expect(link()).toBeNull();
      expect(
        screen.getByText(
          'Can’t open in search: a condition names a field, option or user that is no longer there.',
        ),
      ).not.toBeNull();
    },
  );
});
