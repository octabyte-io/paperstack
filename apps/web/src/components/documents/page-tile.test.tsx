// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Document } from '@/document-list';
import { FilterProvider } from './document-filter';
import { DocumentRow } from './document-row';
import type { RowSelect } from './page-tile';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

const sara = { id: '0190a1b2-c3d4-7e5f-8a9b-000000000021', name: 'Sara Hill', deactivated: false };

const invoice: Document = {
  id: '0190a1b2-c3d4-7e5f-8a9b-000000000001',
  title: 'March invoice',
  fileName: 'march-invoice.pdf',
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: true,
  level: 'delete',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: sara,
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: sara,
  tags: [],
  folder: null,
  values: [],
};

const thumbnailUrl = '/api/documents/0190a1b2-c3d4-7e5f-8a9b-000000000001/thumbnail?v=7';
const ready: Document = { ...invoice, thumbnailUrl, thumbnailPending: false };

/** Fakes the system's Reduce motion setting for components that ask `matchMedia`. */
function fakeReduceMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion: reduce'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

function renderRow(document: Document, select?: RowSelect) {
  return render(
    <FilterProvider chosen={[]} dropped={[]} conditions={[]} fields={[]}>
      <DocumentRow document={document} onOpen={() => undefined} select={select} />
    </FilterProvider>,
  );
}

/** The row's page tile, the picture in it (if any) and the type icon in it. */
const tile = () => document.querySelector<HTMLElement>('[data-page-tile]') as HTMLElement;
const picture = () => tile().querySelector('img');
const icon = () => tile().querySelector('svg');

beforeEach(() => {
  fakeReduceMotion(false);
  // The row's tags line measures its room; jsdom lays nothing out.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the page tile on a document row', () => {
  it('shows the type icon and no picture while the thumbnail is being made', () => {
    renderRow(invoice);
    expect(picture()).toBeNull();
    expect(icon()?.getAttribute('class')).not.toContain('opacity-0');
  });

  it('shows the type icon and no picture after a failure or for a type that never gets one', () => {
    renderRow({ ...invoice, thumbnailPending: false });
    expect(picture()).toBeNull();
    expect(icon()).not.toBeNull();
    cleanup();
    renderRow({ ...invoice, mimeType: 'application/zip', thumbnailPending: false });
    expect(picture()).toBeNull();
    expect(icon()).not.toBeNull();
  });

  it('shows the thumbnail, its shape kept, in place of the icon once it has loaded, fading in', () => {
    renderRow(ready);
    const img = picture();
    expect(img?.getAttribute('src')).toBe(thumbnailUrl);
    expect(img?.getAttribute('alt')).toBe('');
    expect(img?.className).toContain('object-contain');
    // Hidden until loaded, the icon holding the tile meanwhile.
    expect(img?.className).toContain('opacity-0');
    expect(icon()?.parentElement?.className).not.toContain('opacity-0');
    fireEvent.load(img as HTMLImageElement);
    expect(img?.className).toContain('opacity-100');
    expect(img?.className).toContain('transition-opacity');
    expect(img?.className).toContain('duration-500');
    expect(icon()?.parentElement?.className).toContain('opacity-0');
  });

  it('keeps the type icon when the thumbnail fails to load', () => {
    renderRow(ready);
    fireEvent.error(picture() as HTMLImageElement);
    expect(picture()?.className).toContain('opacity-0');
    expect(icon()?.parentElement?.className).not.toContain('opacity-0');
  });

  it('shows the thumbnail without a fade under Reduce motion', () => {
    fakeReduceMotion(true);
    renderRow(ready);
    const img = picture() as HTMLImageElement;
    fireEvent.load(img);
    expect(img.className).toContain('opacity-100');
    expect(img.className).not.toContain('transition');
    expect(icon()?.parentElement?.className).not.toContain('transition');
  });

  it('keeps the same tile size whatever it shows', () => {
    renderRow(invoice);
    const pending = tile().className;
    cleanup();
    renderRow(ready);
    expect(tile().className).toBe(pending);
    expect(pending).toContain('h-10');
    expect(pending).toContain('w-8');
  });
});

describe('selecting a row from its tile', () => {
  it('puts the select box on the tile, keeping the picture, and toggles the row', () => {
    const onToggle = vi.fn();
    renderRow(ready, { selected: false, selecting: false, onToggle });
    const box = screen.getByRole('checkbox', { name: 'Select March invoice' });
    // The box sits on the tile's corner; the picture stays.
    expect(box.parentElement).toBe(tile().parentElement);
    expect(picture()).not.toBeNull();
    fireEvent.click(box);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('toggles the row when the tile itself is tapped, without opening the document', () => {
    const onToggle = vi.fn();
    const onOpen = vi.fn();
    render(
      <FilterProvider chosen={[]} dropped={[]} conditions={[]} fields={[]}>
        <DocumentRow
          document={invoice}
          onOpen={onOpen}
          select={{ selected: false, selecting: false, onToggle }}
        />
      </FilterProvider>,
    );
    fireEvent.click(tile());
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('shows the box ticked on every row once anything is selected', () => {
    renderRow(ready, { selected: true, selecting: true, onToggle: () => undefined });
    const box = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select March invoice' });
    expect(box.checked).toBe(true);
    expect(box.className).not.toContain('opacity-0');
  });

  it('shows no select box for a Viewer', () => {
    renderRow(ready);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(picture()).not.toBeNull();
  });
});
