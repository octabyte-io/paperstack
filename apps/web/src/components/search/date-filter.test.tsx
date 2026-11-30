// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeScreenWidth } from '@/testing/screen-width';
import { SearchBox } from './search-box';
import { SearchFilters } from './search-filters';
import { SearchTyping } from './search-typing';

/** Where the page went: each address pushed as a new history step, and each replaced. */
const router = vi.hoisted(() => ({ pushed: [] as string[], replaced: [] as string[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (address: string) => router.pushed.push(address),
    replace: (address: string) => router.replaced.push(address),
  }),
}));

/** The search page's top-bar box and filter row, for an address holding the search words `words`. */
function page(words: string) {
  return (
    <SearchTyping words={words}>
      <SearchBox />
      <SearchFilters tags={[]} />
    </SearchTyping>
  );
}

/** Opens the search page for the address `/search?q=<words>`. */
function openPage(words: string) {
  window.history.replaceState(null, '', `/search?q=${encodeURIComponent(words)}`);
  return render(page(words));
}

const box = () => screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search documents' });
const filters = () => screen.getByRole('group', { name: 'Filters' });
const dateButton = () => within(filters()).getByRole('button', { name: /^(Date|Last)/ });
const choice = (name: string) => screen.getByRole('option', { name: new RegExp(`^${name}`) });
const address = (words: string) => `/search?q=${encodeURIComponent(words)}`;

async function openDate() {
  await userEvent.click(dateButton());
}

/** Sets the viewer's clock to midday on `day` (`2026-10-14`), in their own time zone. */
function clockAt(day: string) {
  vi.setSystemTime(new Date(`${day}T12:00:00`));
}

beforeEach(() => {
  fakeScreenWidth(false);
  vi.useFakeTimers({ toFake: ['Date'] });
  clockAt('2026-10-14');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  router.pushed.length = 0;
  router.replaced.length = 0;
});

describe('the Date button', () => {
  it.each([
    ['invoice', 'Date'],
    ['invoice after:2026-10-07', 'Last 7 days'],
    ['invoice after:2026-09-14', 'Last 30 days'],
    ['invoice after:2025-10-14', 'Last 12 months'],
    ['invoice AFTER:2026-09-13', 'Date: after 13 Sep'],
    ['invoice before:2026-10-01', 'Date: before 1 Oct'],
    ['invoice on:2026-10-03', 'Date: on 3 Oct'],
    ['invoice on:2025-01-05', 'Date: on 5 Jan 2025'],
    ['invoice after:2026-01-01..2026-02-01', 'Date'],
  ])('reads %j as %j', (words, label) => {
    openPage(words);

    expect(dateButton().textContent).toBe(label);
  });

  it('looks active while the words hold a date word, even one it cannot draw', () => {
    const { unmount } = openPage('invoice');
    expect(dateButton().dataset.active).toBeUndefined();
    unmount();

    openPage('invoice on:2026-01..2026-02');
    expect(dateButton().dataset.active).toBe('true');
  });

  it('writes "Last 30 days" as a fixed day, which stops being "Last 30 days" the next day', async () => {
    const { rerender } = openPage('invoice');
    await openDate();

    await userEvent.click(choice('Last 30 days'));

    expect(box().value).toBe('invoice after:2026-09-14');
    expect(router.pushed).toEqual([address('invoice after:2026-09-14')]);
    expect(dateButton().textContent).toBe('Last 30 days');
    expect(choice('Last 30 days').getAttribute('aria-checked')).toBe('true');

    clockAt('2026-10-15');
    rerender(page('invoice after:2026-09-14'));
    expect(dateButton().textContent).toBe('Date: after 14 Sep');
  });

  it('names the day the browser is on, even when the page was drawn on the day before', async () => {
    clockAt('2026-10-14');
    const drawn = renderToString(page('invoice after:2026-09-14'));
    vi.setSystemTime(new Date('2026-10-15T00:00:01'));
    const holder = document.createElement('div');
    holder.innerHTML = drawn;
    document.body.append(holder);
    const mistakes: unknown[] = [];
    let root: Root | undefined;

    await act(async () => {
      root = hydrateRoot(holder, page('invoice after:2026-09-14'), {
        onRecoverableError: (mistake) => mistakes.push(mistake),
      });
      await Promise.resolve();
    });

    try {
      expect(mistakes).toEqual([]);
      expect(dateButton().textContent).toBe('Date: after 14 Sep');
    } finally {
      act(() => root?.unmount());
      holder.remove();
    }
  });

  it.each([
    ['Last 7 days', 'after:2026-10-07'],
    ['Last 12 months', 'after:2025-10-14'],
  ])('writes %j as %j', async (name, word) => {
    openPage('invoice');
    await openDate();

    await userEvent.click(choice(name));

    expect(box().value).toBe(`invoice ${word}`);
  });

  it('counts 12 months back from 29 February to the 28th', async () => {
    clockAt('2028-02-29');
    openPage('invoice');
    await openDate();

    await userEvent.click(choice('Last 12 months'));

    expect(box().value).toBe('invoice after:2027-02-28');
    expect(dateButton().textContent).toBe('Last 12 months');
  });

  it.each([
    ['On a day', 'on'],
    ['Before a day', 'before'],
    ['After a day', 'after'],
  ])('picks a day on the calendar for %j, writing %s:', async (name, key) => {
    openPage('invoice');
    await openDate();

    await userEvent.click(choice(name));
    await userEvent.click(screen.getByRole('button', { name: 'Saturday, October 3, 2026' }));

    expect(box().value).toBe(`invoice ${key}:2026-10-03`);
    expect(router.pushed).toEqual([address(`invoice ${key}:2026-10-03`)]);
    expect(dateButton().textContent).toBe(`Date: ${key} 3 Oct`);
  });

  it('shows the written day on its calendar, and ticks its choice with the day beneath', async () => {
    openPage('invoice before:2026-08-20');
    await openDate();

    expect(choice('Before a day').getAttribute('aria-checked')).toBe('true');
    expect(choice('Before a day').textContent).toContain('20 Aug');
    await userEvent.click(choice('Before a day'));
    expect(screen.getByRole('grid', { name: 'August 2026' })).not.toBeNull();
  });

  it('replaces the date word where it sits, one step in history for the open menu', async () => {
    openPage('after:2026-01-01 invoice');
    await openDate();

    await userEvent.click(choice('Last 7 days'));
    await userEvent.click(choice('Last 30 days'));

    expect(box().value).toBe('after:2026-09-14 invoice');
    expect(router.pushed).toEqual([address('after:2026-10-07 invoice')]);
    expect(router.replaced).toEqual([address('after:2026-09-14 invoice')]);
  });

  it('removes the date word for "Any time"', async () => {
    openPage('invoice on:2026-10-03 acme');
    await openDate();
    expect(choice('Any time').getAttribute('aria-checked')).toBe('false');

    await userEvent.click(choice('Any time'));

    expect(box().value).toBe('invoice acme');
    expect(dateButton().textContent).toBe('Date');
    expect(choice('Any time').getAttribute('aria-checked')).toBe('true');
  });

  it('says a range is only in the search box, ticking nothing', async () => {
    openPage('invoice after:2026-01-01..2026-02-01');
    await openDate();

    expect(screen.getAllByRole('option').some((option) => option.ariaChecked === 'true')).toBe(
      false,
    );
    expect(
      screen.getByText('Some date words are only in the search box – edit them there.'),
    ).not.toBeNull();
  });

  it("clears every date word with the menu's Clear, ones it cannot draw too", async () => {
    openPage('invoice -after:2026-01-01 on:2026-01..2026-02 tag:paid');
    await openDate();

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));

    expect(box().value).toBe('invoice tag:paid');
    expect(router.pushed).toEqual([address('invoice tag:paid')]);
  });

  it('offers no Clear while the words hold no date word', async () => {
    openPage('invoice tag:paid');
    await openDate();

    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  });

  it('stops adding a date word at 10 key words, saying so, while replacing one still works', async () => {
    const full = 'a:1 b:2 c:3 d:4 e:5 f:6 g:7 h:8 i:9 j:10';
    const { unmount } = openPage(full);
    await openDate();
    expect(screen.getByText('A search holds at most 10 key words')).not.toBeNull();
    await userEvent.click(choice('Last 7 days'));
    expect(router.pushed).toEqual([]);
    unmount();

    openPage('a:1 b:2 c:3 d:4 e:5 f:6 g:7 h:8 i:9 on:2026-10-03');
    await openDate();
    expect(screen.queryByText('A search holds at most 10 key words')).toBeNull();
    await userEvent.click(choice('Last 7 days'));
    expect(box().value).toBe('a:1 b:2 c:3 d:4 e:5 f:6 g:7 h:8 i:9 after:2026-10-07');
  });

  it('works from the keyboard: open, move, pick with Enter or Space, a day too, close with Esc', async () => {
    openPage('invoice');
    dateButton().focus();

    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(box().value).toBe('invoice after:2026-09-14');
    await userEvent.keyboard('{ArrowDown}{ArrowDown} ');
    expect(screen.getByRole('grid', { name: 'October 2026' })).not.toBeNull();
    await userEvent.keyboard('{ArrowLeft}{Enter}');
    expect(box().value).toBe('invoice on:2026-10-13');

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Date' })).toBeNull();
    expect(document.activeElement).toBe(dateButton());
  });
});

describe('on a phone', () => {
  it('opens the Date menu as a bottom sheet', async () => {
    fakeScreenWidth(true);
    openPage('invoice');
    await openDate();

    const sheet = screen.getByRole('dialog', { name: 'Date' });
    await userEvent.click(within(sheet).getByRole('option', { name: /^Last 7 days/ }));
    expect(router.pushed).toEqual([address('invoice after:2026-10-07')]);
  });
});
