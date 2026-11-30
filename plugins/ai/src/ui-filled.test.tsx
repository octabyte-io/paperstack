// @vitest-environment jsdom
// The "Filled in automatically" card in AI's "AI suggestions" section: drawn with `sectionProps()`
// and Testing Library, the `suggestions` call's answer set. Above the "Waiting for you" card, a
// line per value AI filled in itself: its label, the value written, "Was: …" for a replaced
// title, or who changed it since; none at all while nothing was filled. In light and dark mode.
import type { JsonValue } from '@octabyte-io/paperstack-plugin-sdk';
import { sectionProps } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import ui from './ui.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

const SuggestionsSection = ui.sections.suggestions;

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const titleFill = {
  id: crypto.randomUUID(),
  kind: 'title',
  value: 'Acme invoice INV-2041',
  was: 'invoice',
  versionNumber: 1,
  filledAt: minutesAgo(4),
  changedSince: false,
  state: 'filled',
  decidedAt: null,
  decidedBy: null,
};

const descriptionFill = {
  id: crypto.randomUUID(),
  kind: 'description',
  value: 'Hosting and support for September 2026.',
  was: null,
  versionNumber: 1,
  filledAt: minutesAgo(4),
  changedSince: false,
  state: 'filled',
  decidedAt: null,
  decidedBy: null,
};

const waitingDescription = {
  id: crypto.randomUUID(),
  kind: 'description',
  value: 'Hosting and support for September 2026, due 20 October.',
  state: 'suggested',
  versionNumber: 1,
  edited: false,
  decidedAt: null,
  decidedBy: null,
};

/** A `suggestions` answer: OpenAI set up, its run done on upload 4 minutes ago, with `changes`. */
const answerWith = (changes: Record<string, unknown> = {}) => ({
  setUp: true,
  provider: 'OpenAI',
  versionNumber: 1,
  justAdded: false,
  noWordsYet: false,
  newerWords: false,
  now: { title: 'Acme invoice INV-2041', description: '', tagIds: [] },
  run: {
    state: 'done',
    reason: null,
    versionNumber: 1,
    startedHow: 'upload',
    askedBy: null,
    startedAt: minutesAgo(5),
    finishedAt: minutesAgo(4),
  },
  suggestions: [],
  tags: [],
  filled: [],
  ...changes,
});

/** The section drawn with the `suggestions` call answering `answer`. */
function drawn(answer: JsonValue) {
  const props = sectionProps({ manifest, calls: { suggestions: { answer } } });
  render(<SuggestionsSection {...props} />);
}

/** Every colour drawn inline in the page: each must be one of the page's theme colours. */
function expectThemeColoursOnly() {
  const colours = [...document.body.querySelectorAll<HTMLElement>('[style]')].flatMap((element) =>
    ['color', 'background', 'background-color', 'border-color']
      .map((name) => element.style.getPropertyValue(name))
      .filter((value) => value !== ''),
  );
  for (const colour of colours) expect(colour).toMatch(/^var\(--[\w-]+\)$/u);
}

/** The headings in the section, in page order. */
const headings = () => screen.queryAllByRole('heading').map((heading) => heading.textContent);

describe('the “Filled in automatically” card', () => {
  it.each(['light', 'dark'])(
    'shows each filled value above “Waiting for you”, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn(answerWith({ filled: [titleFill], suggestions: [waitingDescription] }));

      const filled = await screen.findByRole('list', { name: 'Filled in automatically' });
      expect(headings()).toEqual(['Filled in automatically', 'Waiting for you']);
      const title = within(filled).getByRole('listitem', { name: 'Title' });
      expect(title.textContent).toContain('Acme invoice INV-2041');
      expect(title.textContent).toContain('Was: invoice');
      expect(within(title).getByRole('button').getAttribute('aria-label')).toBe('Undo Title');
      const footer = filled.closest('section')?.querySelector('footer');
      expect(footer?.textContent).toContain('OpenAI · on upload · 4 minutes ago');
      const waiting = screen.getByRole('listitem', { name: 'Description' });
      expect(waiting.textContent).toContain(
        'Hosting and support for September 2026, due 20 October.',
      );
      expect(
        filled.compareDocumentPosition(waiting) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expectThemeColoursOnly();
    },
  );

  it('says a value was changed since, naming no one', async () => {
    drawn(
      answerWith({
        filled: [
          { ...titleFill, changedSince: true },
          { ...descriptionFill, changedSince: true },
        ],
      }),
    );

    const filled = await screen.findByRole('list', { name: 'Filled in automatically' });
    const title = within(filled).getByRole('listitem', { name: 'Title' });
    expect(title.textContent).toContain('Changed since · can’t be undone here');
    expect(title.textContent).not.toContain('Was:');
    const description = within(filled).getByRole('listitem', { name: 'Description' });
    expect(description.textContent).toContain('Changed since · can’t be undone here');
  });

  it('shows no “Waiting for you” heading while nothing else waits', async () => {
    drawn(answerWith({ filled: [titleFill, descriptionFill] }));

    await screen.findByRole('list', { name: 'Filled in automatically' });
    expect(headings()).toEqual(['Filled in automatically']);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('is not there while nothing was filled: only the waiting card shows, as before', async () => {
    drawn(answerWith({ suggestions: [waitingDescription] }));

    await screen.findByRole('listitem', { name: 'Description' });
    expect(screen.queryByRole('list', { name: 'Filled in automatically' })).toBeNull();
    expect(headings()).toEqual([]);
    expect(document.querySelector('footer')?.textContent).toContain('OpenAI · on upload');
  });
});
