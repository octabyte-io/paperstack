// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SearchWordProblem } from '@/search-word-problems';
import { expectLearnMore } from '@/testing/learn-more';
import { SearchWordsCard } from './search-words-card';

/** Where the card sent the person: each address pushed as a new history step, and each replaced. */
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

/** The search words in the address `pushed`, exactly as they were typed. */
const wordsIn = (pushed: string | undefined) =>
  new URL(pushed ?? '', 'http://web').searchParams.get('q');

/** The problem the api lists for the word between `start` and `end` of `words`. */
const problemIn = (
  words: string,
  word: string,
  kind: SearchWordProblem['kind'],
  more: Partial<SearchWordProblem> = {},
): SearchWordProblem => {
  const start = words.indexOf(word);
  return { word, start, end: start + word.length, kind, ...more };
};

describe('the card listing search words not understood', () => {
  it('searches again with only that word replaced by the guess, as a new history step', async () => {
    const words = 'invoice  custmer:acme "a, b" -tag:pais';
    render(
      <SearchWordsCard
        words={words}
        problems={[
          problemIn(words, 'custmer:acme', 'unknown_key', { suggestion: 'customer:acme' }),
        ]}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'customer:acme' }));

    expect(router.pushed.map(wordsIn)).toEqual(['invoice  customer:acme "a, b" -tag:pais']);
    expect(router.replaced).toEqual([]);
  });

  it('keeps a leading - with the guess, and the other mistake as typed', async () => {
    const words = 'custmer:acme -tag:pais';
    render(
      <SearchWordsCard
        words={words}
        problems={[
          problemIn(words, 'custmer:acme', 'unknown_key', { suggestion: 'customer:acme' }),
          problemIn(words, '-tag:pais', 'unknown_value', { suggestion: '-tag:paid' }),
        ]}
      />,
    );

    expect(screen.getByText('2 words weren’t understood, so nothing was searched')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '-tag:paid' }));

    expect(router.pushed.map(wordsIn)).toEqual(['custmer:acme -tag:paid']);
  });

  it('offers each person called that name as a button, by email', async () => {
    const words = 'contract by:sara';
    render(
      <SearchWordsCard
        words={words}
        problems={[
          problemIn(words, 'by:sara', 'several_people', {
            choices: ['by:sara@acme.com', 'by:sara.k@acme.com'],
          }),
        ]}
      />,
    );

    expect(screen.getByText('Several people are called “sara”. Pick one:')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'by:sara.k@acme.com' }));

    expect(screen.getByRole('button', { name: 'by:sara@acme.com' })).toBeTruthy();
    expect(router.pushed.map(wordsIn)).toEqual(['contract by:sara.k@acme.com']);
  });

  it('offers the quoted key as the fix when a built-in key wins over a field', async () => {
    const words = 'type:contract';
    render(
      <SearchWordsCard
        words={words}
        problems={[
          problemIn(words, 'type:contract', 'builtin_key_wins', {
            key: { kind: 'builtin', name: 'type' },
            suggestion: '"Type":contract',
          }),
        ]}
      />,
    );

    expect(
      screen.getByText('type: is the file type; for your field write "Type":contract'),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '"Type":contract' }));

    expect(router.pushed.map(wordsIn)).toEqual(['"Type":contract']);
  });

  it('offers no button when there is no guess', () => {
    const words = 'tag:xyz';
    render(
      <SearchWordsCard
        words={words}
        problems={[
          problemIn(words, 'tag:xyz', 'unknown_value', { key: { kind: 'builtin', name: 'tag' } }),
        ]}
      />,
    );

    expect(screen.getByText('No tag called “xyz”.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('Did you mean')).toBeNull();
  });

  it('is a solid card in the content, not glass', () => {
    const words = 'custmer:acme';
    render(<SearchWordsCard words={words} problems={[problemIn(words, words, 'unknown_key')]} />);
    const card = screen.getByRole('alert', { name: 'Search words not understood' });

    expect(card.className).toContain('bg-surface');
    expect(card.className).not.toMatch(/glass|backdrop-blur/);
  });

  it('links to "Every search key" in the User guide', () => {
    const words = 'custmer:acme';
    render(<SearchWordsCard words={words} problems={[problemIn(words, words, 'unknown_key')]} />);

    expectLearnMore(screen.getByRole('alert', { name: 'Search words not understood' }), {
      topic: 'every search key',
      page: 'user/search.md',
      heading: 'every-search-key',
    });
  });
});
