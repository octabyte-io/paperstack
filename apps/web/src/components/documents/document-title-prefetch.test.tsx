// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentTitleLink } from '@/components/documents/document-row';

// A link left to prefetch draws its page on the server as soon as it scrolls into view. A
// document's page asks the api for the document, the folders and the limits, so a list of titles
// prefetching would ask it for every document on show, and soon be told "Too many requests".

vi.mock('next/link', () => ({
  default: ({
    prefetch,
    children,
    ...rest
  }: ComponentProps<'a'> & { prefetch?: boolean | null }) => (
    <a {...rest} data-prefetch={String(prefetch)}>
      {children}
    </a>
  ),
}));

afterEach(cleanup);

describe("a document's title link", () => {
  it('opens its document page without prefetching it', () => {
    render(<DocumentTitleLink id="d1">Lease contract</DocumentTitleLink>);

    const link = screen.getByRole('link', { name: 'Lease contract' });
    expect(link.getAttribute('href')).toBe('/documents/d1');
    expect(link.dataset['prefetch']).toBe('false');
  });
});
