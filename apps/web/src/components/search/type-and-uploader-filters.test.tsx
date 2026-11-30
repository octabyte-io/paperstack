// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListedUser } from '@/user-list';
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

/** The signed-in user's teammates, as the user list gives them (that user left out). */
const teammates: ListedUser[] = [
  { id: 'u2', name: 'Lina Park', email: 'lina@example.com', deactivated: false },
  { id: 'u3', name: 'Sara Khan', email: 'sara@example.com', deactivated: false },
];

/** The search page's top-bar box and filter row, for an address holding the search words `words`. */
function page(words: string) {
  return (
    <SearchTyping words={words}>
      <SearchBox />
      <SearchFilters tags={[]} teammates={teammates} />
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
const typeButton = () => within(filters()).getByRole('button', { name: /^Type/ });
const byButton = () => within(filters()).getByRole('button', { name: /^Uploaded by/ });
const option = (name: string | RegExp) => screen.getByRole('option', { name });
const ticked = () =>
  screen
    .getAllByRole('option')
    .filter((each) => each.getAttribute('aria-checked') === 'true')
    .map((each) => each.textContent);
const address = (words: string) => `/search?q=${encodeURIComponent(words)}`;
const onlyInBoxLine = (words: string) =>
  screen.queryByText(`Some ${words} are only in the search box – edit them there.`);

beforeEach(() => {
  fakeScreenWidth(false);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.pushed.length = 0;
  router.replaced.length = 0;
});

describe('the Type button', () => {
  it.each([
    ['invoice', 'Type'],
    ['invoice TYPE:PDF', 'Type: PDF'],
    ['type:pdf,word invoice', 'Type: PDF +1'],
    ['type:image invoice type:excel', 'Type: Image +1'],
  ])('reads %j as %j', (words, label) => {
    openPage(words);

    expect(typeButton().textContent).toBe(label);
  });

  it('offers PDF, Word, Excel and Image, ticking those of the words', async () => {
    openPage('invoice type:word,pdf');

    await userEvent.click(typeButton());

    expect(screen.getAllByRole('option').map((each) => each.textContent)).toEqual([
      'PDF',
      'Word',
      'Excel',
      'Image',
    ]);
    expect(ticked()).toEqual(['PDF', 'Word']);
  });

  it('joins a second ticked type to the same word and searches at once', async () => {
    openPage('invoice type:pdf acme');
    await userEvent.click(typeButton());

    await userEvent.click(option('Word'));

    expect(box().value).toBe('invoice type:pdf,word acme');
    expect(router.pushed).toEqual([address('invoice type:pdf,word acme')]);
  });

  it('keeps typing not yet sent with Enter', async () => {
    openPage('invoice');
    await userEvent.type(box(), ' acme');

    await userEvent.click(typeButton());
    await userEvent.click(option('PDF'));

    expect(box().value).toBe('invoice acme type:pdf');
    expect(router.pushed).toEqual([address('invoice acme type:pdf')]);
  });

  it('unticks a type, the word going with its last value', async () => {
    openPage('invoice type:pdf,word');
    await userEvent.click(typeButton());

    await userEvent.click(option('PDF'));
    await userEvent.click(option('Word'));

    expect(router.pushed).toEqual([address('invoice type:word')]);
    expect(router.replaced).toEqual([address('invoice')]);
  });

  it('says a "not" word or an unknown type is only in the box, ticking nothing', async () => {
    openPage('invoice -type:pdf type:docx');

    expect(typeButton().textContent).toBe('Type');
    expect(typeButton().dataset.active).toBe('true');
    await userEvent.click(typeButton());
    expect(ticked()).toEqual([]);
    expect(onlyInBoxLine('type words')).not.toBeNull();
  });

  it('has its own Clear, cutting every type word', async () => {
    openPage('invoice type:pdf -type:word tag:paid');
    await userEvent.click(typeButton());

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));

    expect(box().value).toBe('invoice tag:paid');
    expect(router.pushed).toEqual([address('invoice tag:paid')]);
  });

  it('works from the keyboard: open, move, tick with Space or Enter, close with Esc', async () => {
    openPage('invoice');
    typeButton().focus();

    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{ArrowDown} ');
    expect(box().value).toBe('invoice type:word');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(box().value).toBe('invoice type:word,excel');

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Type' })).toBeNull();
    expect(document.activeElement).toBe(typeButton());
  });

  it('stops adding at 10 key words, saying so', async () => {
    openPage('tag:paid by:me a:1 b:2 c:3 d:4 e:5 f:6 g:7 h:8');
    await userEvent.click(typeButton());

    expect(screen.getByText('A search holds at most 10 key words')).not.toBeNull();
    await userEvent.click(option('PDF'));
    expect(router.pushed).toEqual([]);
  });

  it('still joins a type to its word at 10 key words, as that adds no key word', async () => {
    openPage('type:pdf by:me a:1 b:2 c:3 d:4 e:5 f:6 g:7 h:8');
    await userEvent.click(typeButton());

    expect(screen.queryByText('A search holds at most 10 key words')).toBeNull();
    await userEvent.click(option('Word'));
    expect(router.pushed).toEqual([address('type:pdf,word by:me a:1 b:2 c:3 d:4 e:5 f:6 g:7 h:8')]);
  });
});

describe('the Uploaded by button', () => {
  it.each([
    ['invoice', 'Uploaded by'],
    ['invoice BY:ME', 'Uploaded by: Me'],
    ['by:me,SARA@example.com', 'Uploaded by: Me +1'],
    ['by:lina@example.com', 'Uploaded by: Lina Park'],
  ])('reads %j as %j', (words, label) => {
    openPage(words);

    expect(byButton().textContent).toBe(label);
  });

  it('offers "Me" first, then each teammate by name with their email beneath', async () => {
    openPage('invoice');

    await userEvent.click(byButton());

    expect(screen.getAllByRole('option').map((each) => each.textContent)).toEqual([
      'Me',
      'Lina Parklina@example.com',
      'Sara Khansara@example.com',
    ]);
  });

  it('writes by:me, then joins a teammate by email to the same word', async () => {
    openPage('invoice');
    await userEvent.click(byButton());

    await userEvent.click(option('Me'));
    await userEvent.click(option(/^Sara Khan/));

    expect(box().value).toBe('invoice by:me,sara@example.com');
    expect(router.pushed).toEqual([address('invoice by:me')]);
    expect(router.replaced).toEqual([address('invoice by:me,sara@example.com')]);
  });

  it('narrows the teammates as you type in its box', async () => {
    openPage('invoice');
    await userEvent.click(byButton());

    await userEvent.type(screen.getByRole('combobox', { name: 'Find a teammate' }), 'sa');

    expect(screen.getAllByRole('option').map((each) => each.textContent)).toEqual([
      'Sara Khansara@example.com',
    ]);
  });

  it('narrows the teammates by email too', async () => {
    openPage('invoice');
    await userEvent.click(byButton());

    await userEvent.type(screen.getByRole('combobox', { name: 'Find a teammate' }), 'lina@');

    expect(screen.getAllByRole('option').map((each) => each.textContent)).toEqual([
      'Lina Parklina@example.com',
    ]);
  });

  it('ticks nothing for a deleted user in the words, and says it is only in the box', async () => {
    openPage('invoice by:gone@example.com');

    expect(byButton().textContent).toBe('Uploaded by');
    expect(byButton().dataset.active).toBe('true');
    await userEvent.click(byButton());
    expect(ticked()).toEqual([]);
    expect(onlyInBoxLine('uploaded by words')).not.toBeNull();
  });

  it('has its own Clear, cutting every uploaded by word', async () => {
    openPage('by:me invoice -by:sara@example.com');
    await userEvent.click(byButton());

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));

    expect(box().value).toBe('invoice');
  });

  it('says so when the teammates could not be loaded, still offering "Me"', async () => {
    window.history.replaceState(null, '', '/search?q=invoice');
    render(
      <SearchTyping words="invoice">
        <SearchFilters tags={[]} teammates="failed" />
      </SearchTyping>,
    );

    await userEvent.click(byButton());

    expect(screen.getAllByRole('option').map((each) => each.textContent)).toEqual(['Me']);
    expect(screen.getByText('Teammates could not be loaded. Reload the page.')).not.toBeNull();
  });

  it('says how long to wait in each menu whose list the flood limit refused', async () => {
    const wait = 'Too many requests. Try again in 8 seconds.';
    window.history.replaceState(null, '', '/search?q=invoice');
    render(
      <SearchTyping words="invoice">
        <SearchFilters tags="failed" teammates="failed" fields="failed" tooManyRequests={wait} />
      </SearchTyping>,
    );

    for (const name of [/^Tags/, /^Uploaded by/, /^Fields/]) {
      await userEvent.click(within(filters()).getByRole('button', { name }));

      expect(screen.getByText(wait)).not.toBeNull();
      expect(screen.queryByText(/could not be loaded/)).toBeNull();
      await userEvent.keyboard('{Escape}');
    }
  });
});
