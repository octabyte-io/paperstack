// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SearchBox } from './search-box';
import { SearchTyping } from './search-typing';

/** Where the box sent the person: each address pushed as a new history step, and each replaced. */
const router = vi.hoisted(() => ({ pushed: [] as string[], replaced: [] as string[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (address: string) => router.pushed.push(address),
    replace: (address: string) => router.replaced.push(address),
  }),
}));

afterEach(() => {
  cleanup();
  router.pushed.length = 0;
  router.replaced.length = 0;
});

/** The box on a page whose address holds the search words `words`. */
function renderBox(words?: string) {
  render(
    <SearchTyping words={words}>
      <SearchBox />
    </SearchTyping>,
  );
}

const box = () => screen.getByRole('searchbox', { name: 'Search documents' });

describe('the search box in the top bar', () => {
  it('does nothing while the person types', async () => {
    renderBox();

    await userEvent.type(box(), 'contract acme');

    expect(box()).toHaveProperty('value', 'contract acme');
    expect(router.pushed).toEqual([]);
    expect(router.replaced).toEqual([]);
  });

  it('goes to the results for the words on Enter, as a new history step', async () => {
    renderBox();

    await userEvent.type(box(), 'tax & 2026{Enter}');

    expect(router.pushed).toEqual(['/search?q=tax%20%26%202026']);
    expect(router.replaced).toEqual([]);
  });

  it('does nothing on Enter in an empty or spaces-only box', async () => {
    renderBox();

    await userEvent.type(box(), '{Enter}');
    await userEvent.type(box(), '   {Enter}');

    expect(router.pushed).toEqual([]);
  });

  it('shows the words it was given, so a typo can be fixed and searched again', async () => {
    renderBox('contarct');

    expect(box()).toHaveProperty('value', 'contarct');
    await userEvent.clear(box());
    await userEvent.type(box(), 'contract{Enter}');

    expect(router.pushed).toEqual(['/search?q=contract']);
  });

  it('clears the box with the × button', async () => {
    renderBox('contract');

    await userEvent.click(screen.getByRole('button', { name: 'Clear the search' }));

    expect(box()).toHaveProperty('value', '');
    expect(document.activeElement).toBe(box());
  });

  it('offers no × button while the box is empty', () => {
    renderBox();

    expect(screen.queryByRole('button', { name: 'Clear the search' })).toBeNull();
  });

  it('clears the box with Esc', async () => {
    renderBox('contract');

    await userEvent.type(box(), '{Escape}');

    expect(box()).toHaveProperty('value', '');
  });

  it('puts the cursor in the box on /', async () => {
    renderBox();

    await userEvent.keyboard('/');

    expect(document.activeElement).toBe(box());
    expect(box()).toHaveProperty('value', '');
  });

  it('types a normal slash when the person is typing in another field', async () => {
    render(
      <>
        <input aria-label="Title" />
        <SearchTyping>
          <SearchBox />
        </SearchTyping>
      </>,
    );
    const other = screen.getByRole('textbox', { name: 'Title' });

    await userEvent.type(other, 'a/b');

    expect(document.activeElement).toBe(other);
    expect(other).toHaveProperty('value', 'a/b');
    expect(box()).toHaveProperty('value', '');
  });

  it('on a phone, turns the top bar into the box with the magnifier and back with the arrow', async () => {
    renderBox();
    const magnifier = screen.getByRole('button', { name: 'Search' });

    // Below `sm` only the magnifier shows; the box itself is hidden until it is opened.
    expect(magnifier.className).toMatch(/(^| )sm:hidden( |$)/);
    expect(box().closest('form')?.className).toMatch(/(^| )hidden sm:flex( |$)/);

    await userEvent.click(magnifier);

    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
    expect(box().closest('form')?.className).not.toMatch(/(^| )hidden( |$)/);
    expect(box().closest('[data-fills-bar]')).not.toBeNull();
    expect(document.activeElement).toBe(box());

    await userEvent.click(screen.getByRole('button', { name: 'Close the search' }));

    expect(screen.getByRole('button', { name: 'Search' })).toBeDefined();
    expect(box().closest('[data-fills-bar]')).toBeNull();
    expect(box().closest('form')?.className).toMatch(/(^| )hidden sm:flex( |$)/);
  });
});
