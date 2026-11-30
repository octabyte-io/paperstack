// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentTag } from '@/tag-line';
import { fakeScreenWidth } from '@/testing/screen-width';
import { SearchBox } from './search-box';
import { SearchFilters } from './search-filters';
import { NoResults } from './search-notes';
import { SearchTyping } from './search-typing';

/** Where the page went: each address pushed as a new history step, and each replaced. */
const router = vi.hoisted(() => ({ pushed: [] as string[], replaced: [] as string[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (address: string) => router.pushed.push(address),
    replace: (address: string) => router.replaced.push(address),
  }),
}));

const tags: DocumentTag[] = [
  { id: 't1', name: 'Paid', color: 'green' },
  { id: 't2', name: 'Tax', color: 'blue' },
  { id: 't3', name: 'Needs review', color: 'amber' },
  { id: 't4', name: 'Größe ✓', color: 'red' },
];

/** The search page's top-bar box and filter row, for an address holding the search words `words`. */
function page(words: string) {
  return (
    <SearchTyping words={words}>
      <SearchBox />
      <SearchFilters tags={tags} />
    </SearchTyping>
  );
}

/** Opens the search page for the address `/search?q=<words>` (with `more` of its query after). */
function openPage(words: string, more = '') {
  window.history.replaceState(null, '', `/search?q=${encodeURIComponent(words)}${more}`);
  return render(page(words));
}

const box = () => screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search documents' });
const filters = () => screen.getByRole('group', { name: 'Filters' });
const tagsButton = () => within(filters()).getByRole('button', { name: /^Tags/ });
const tagOption = (name: string) => screen.getByRole('option', { name });
const address = (words: string) => `/search?q=${encodeURIComponent(words)}`;

async function openTags() {
  await userEvent.click(tagsButton());
}

beforeEach(() => {
  fakeScreenWidth(false);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.pushed.length = 0;
  router.replaced.length = 0;
});

describe('the Tags button', () => {
  it.each([
    ['invoice', 'Tags'],
    ['invoice TAG:PAID', 'Tags: Paid'],
    ['tag:paid invoice tag:"needs review"', 'Tags: Paid +1'],
    ['tag:paid tag:tax tag:"größe ✓"', 'Tags: Paid +2'],
  ])('reads %j as %j', (words, label) => {
    openPage(words);

    expect(tagsButton().textContent).toBe(label);
  });

  it('looks active only while the words hold a tag word', () => {
    const { unmount } = openPage('invoice');
    expect(tagsButton().dataset.active).toBeUndefined();
    unmount();

    openPage('invoice tag:paid');
    expect(tagsButton().dataset.active).toBe('true');
  });

  it('ticks the tags of the words in its menu, each with its colour dot', async () => {
    openPage('invoice tag:paid tag:TAX');

    await openTags();

    expect(tagOption('Paid').getAttribute('aria-checked')).toBe('true');
    expect(tagOption('Tax').getAttribute('aria-checked')).toBe('true');
    expect(tagOption('Needs review').getAttribute('aria-checked')).toBe('false');
    expect(tagOption('Paid').querySelector('.rounded-full')).not.toBeNull();
  });

  it('narrows the list as you type in its box', async () => {
    openPage('invoice');
    await openTags();

    await userEvent.type(screen.getByRole('combobox', { name: 'Find a tag' }), 'ta');

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Tax']);
  });

  it('ticks nothing for a tag not in the list (a deleted one), and says it is only in the box', async () => {
    openPage('invoice tag:gone');

    expect(tagsButton().textContent).toBe('Tags');
    expect(tagsButton().dataset.active).toBe('true');
    await openTags();
    expect(screen.getAllByRole('option').some((option) => option.ariaChecked === 'true')).toBe(
      false,
    );
    expect(
      screen.getByText('Some tag words are only in the search box – edit them there.'),
    ).not.toBeNull();
  });

  it('says tag words it cannot draw are only in the box, ticking those it can', async () => {
    openPage('invoice tag:paid -tag:tax');

    expect(tagsButton().textContent).toBe('Tags: Paid');
    await openTags();

    expect(tagOption('Paid').getAttribute('aria-checked')).toBe('true');
    expect(tagOption('Tax').getAttribute('aria-checked')).toBe('false');
    expect(
      screen.getByText('Some tag words are only in the search box – edit them there.'),
    ).not.toBeNull();
  });

  it('offers no "only in the box" line when every tag word ticks', async () => {
    openPage('invoice tag:paid');
    await openTags();

    expect(screen.queryByText(/only in the search box/)).toBeNull();
  });
});

describe('clicking a tag', () => {
  it('writes its word at the end of the box and searches at once', async () => {
    openPage('invoice');
    await openTags();

    await userEvent.click(tagOption('Paid'));

    expect(box().value).toBe('invoice tag:Paid');
    expect(router.pushed).toEqual([address('invoice tag:Paid')]);
    expect(tagsButton().textContent).toBe('Tags: Paid');
  });

  it('keeps typing not yet sent with Enter', async () => {
    openPage('invoice');
    await userEvent.type(box(), ' acme');

    await openTags();
    await userEvent.click(tagOption('Paid'));

    expect(box().value).toBe('invoice acme tag:Paid');
    expect(router.pushed).toEqual([address('invoice acme tag:Paid')]);
  });

  it('unticks a ticked tag, cutting its word out wherever it sits', async () => {
    openPage('tag:paid invoice  acme');
    await openTags();

    await userEvent.click(tagOption('Paid'));

    expect(box().value).toBe('invoice  acme');
    expect(router.pushed).toEqual([address('invoice  acme')]);
    expect(tagsButton().textContent).toBe('Tags');
  });

  it('quotes a name with spaces or non-English letters, which survives the address', async () => {
    openPage('invoice');
    await openTags();

    await userEvent.click(tagOption('Größe ✓'));

    expect(router.pushed).toEqual(['/search?q=invoice%20tag%3A%22Gr%C3%B6%C3%9Fe%20%E2%9C%93%22']);
    expect(decodeURIComponent(router.pushed[0] ?? '')).toBe('/search?q=invoice tag:"Größe ✓"');
  });

  it('pushes one history step for the first change in an open menu and replaces it after', async () => {
    openPage('invoice');
    await openTags();

    await userEvent.click(tagOption('Paid'));
    await userEvent.click(tagOption('Tax'));
    await userEvent.click(tagOption('Paid'));

    expect(router.pushed).toEqual([address('invoice tag:Paid')]);
    expect(router.replaced).toEqual([
      address('invoice tag:Paid tag:Tax'),
      address('invoice tag:Tax'),
    ]);
  });

  it('pushes a new history step again once the menu was closed and opened', async () => {
    openPage('invoice');
    await openTags();
    await userEvent.click(tagOption('Paid'));
    await userEvent.keyboard('{Escape}');

    await openTags();
    await userEvent.click(tagOption('Tax'));

    expect(router.pushed).toEqual([
      address('invoice tag:Paid'),
      address('invoice tag:Paid tag:Tax'),
    ]);
    expect(router.replaced).toEqual([]);
  });

  it('keeps an open details panel and viewer open in the address', async () => {
    const id = '0b4f3ea0-1111-4222-8333-944445555666';
    openPage('invoice', `&document=${id}&preview`);
    await openTags();

    await userEvent.click(tagOption('Paid'));

    const [pushed] = router.pushed;
    const query = new URL(pushed ?? '', 'http://web.test').searchParams;
    expect(query.get('q')).toBe('invoice tag:Paid');
    expect(query.get('document')).toBe(id);
    expect(query.has('preview')).toBe(true);
  });

  it('stops adding at 10 key words, saying so, while unticking still works', async () => {
    const words = 'tag:paid by:me type:pdf a:1 b:2 c:3 d:4 e:5 f:6 g:7';
    openPage(words);
    await openTags();

    expect(screen.getByText('A search holds at most 10 key words')).not.toBeNull();
    await userEvent.click(tagOption('Tax'));
    expect(router.pushed).toEqual([]);

    await userEvent.click(tagOption('Paid'));
    expect(router.pushed).toEqual([address('by:me type:pdf a:1 b:2 c:3 d:4 e:5 f:6 g:7')]);
  });

  it('works from the keyboard: open, move, tick with Enter or Space, close with Esc', async () => {
    openPage('invoice');
    tagsButton().focus();

    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(box().value).toBe('invoice tag:Tax');
    await userEvent.keyboard('{ArrowUp} ');
    expect(box().value).toBe('invoice tag:Tax tag:Paid');

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Tags' })).toBeNull();
    expect(document.activeElement).toBe(tagsButton());
  });
});

describe('when the ticks change', () => {
  it('does not change while the person types in the box, only once the search runs', async () => {
    const { rerender } = openPage('invoice');

    await userEvent.type(box(), ' tag:paid');
    expect(tagsButton().textContent).toBe('Tags');

    // Enter opened the results for the new words.
    await userEvent.keyboard('{Enter}');
    rerender(page('invoice tag:paid'));
    expect(tagsButton().textContent).toBe('Tags: Paid');
  });
});

describe('Clear', () => {
  it("clears every word of the menu's key, ones it cannot draw too", async () => {
    openPage('invoice tag:paid -tag:tax has:tag acme');
    await openTags();

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));

    expect(box().value).toBe('invoice acme');
    expect(router.pushed).toEqual([address('invoice acme')]);
  });

  it('is offered only while the key holds a word', async () => {
    openPage('invoice type:pdf');
    await openTags();

    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  });
});

describe('Clear filters', () => {
  it('shows only while the words of the search hold a key word', () => {
    const { unmount } = openPage('invoice acme');
    expect(within(filters()).queryByRole('button', { name: 'Clear filters' })).toBeNull();
    unmount();

    openPage('invoice tg:paid');
    expect(within(filters()).queryByRole('button', { name: 'Clear filters' })).not.toBeNull();
  });

  it('cuts every key word, keeps the free words and unsent typing, and searches once', async () => {
    openPage('invoice tag:paid -type:pdf');
    await userEvent.type(box(), ' acme');

    await userEvent.click(within(filters()).getByRole('button', { name: 'Clear filters' }));

    expect(box().value).toBe('invoice acme');
    expect(router.pushed).toEqual([address('invoice acme')]);
  });

  it('is offered by the "no results" note too, while the words hold a key word', () => {
    const { unmount } = render(
      <SearchTyping words="invoice tag:paid">
        <NoResults />
      </SearchTyping>,
    );
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeNull();
    unmount();

    render(
      <SearchTyping words="invoice">
        <NoResults />
      </SearchTyping>,
    );
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });
});

describe('on a phone', () => {
  it('scrolls the row sideways and opens the menu as a bottom sheet', async () => {
    fakeScreenWidth(true);
    openPage('invoice');

    expect(filters().className).toMatch(/(^| )overflow-x-auto( |$)/);
    await openTags();

    const sheet = screen.getByRole('dialog', { name: 'Tags' });
    expect(within(sheet).getByRole('option', { name: 'Paid' })).not.toBeNull();
    await userEvent.click(within(sheet).getByRole('option', { name: 'Paid' }));
    expect(router.pushed).toEqual([address('invoice tag:Paid')]);
  });
});
