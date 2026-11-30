// @vitest-environment jsdom
// The Tags row of AI's "AI suggestions" section, tested as a plugin author tests a section: drawn
// with `sectionProps()` and Testing Library, the `suggestions` call's answer set. Existing tags show
// as chips in their own colour and saved name, new ones as dashed chips with a "new" badge, names
// as plain text, for editors and Viewers alike, and read-only once the document went to the trash.
// Each in light and dark mode.
import { sectionProps, type SetAnswer } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import { trashedAtFirstDecision } from '../testing/section.js';
import ui from './ui.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

const SuggestionsSection = ui.sections.suggestions;

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** A tag suggestion as the `suggestions` call answers it: existing when `color` is given. */
const tag = (name: string, color: string | null = null) => ({
  id: crypto.randomUUID(),
  state: 'suggested',
  versionNumber: 1,
  decidedAt: null as string | null,
  decidedBy: null,
  tagId: color === null ? null : crypto.randomUUID(),
  name,
  color,
  new: color === null,
});

/** A `suggestions` answer of a done run with a title waiting and `tags`. */
const answerWith = (tags: readonly ReturnType<typeof tag>[], suggestions = [titleRow]) => ({
  setUp: true,
  provider: 'OpenAI',
  versionNumber: 1,
  justAdded: false,
  noWordsYet: false,
  newerWords: false,
  now: { title: 'invoice-1042', description: '', tagIds: [] },
  run: {
    state: 'done',
    reason: null,
    versionNumber: 1,
    startedAt: minutesAgo(13),
    finishedAt: minutesAgo(12),
  },
  suggestions,
  tags,
});

const titleRow = {
  id: crypto.randomUUID(),
  kind: 'title',
  value: 'Invoice 1042 from Acme Corporation',
  state: 'suggested',
  versionNumber: 1,
  edited: false,
  decidedAt: null,
  decidedBy: null,
};

const invoiceTags = [tag('Acme', 'green'), tag('invoice', 'red'), tag('Q3-2026')];

/** The section drawn for a person of `role`, the `suggestions` call answering `answer`. */
function drawn(answer: SetAnswer, role: 'member' | 'viewer' = 'member') {
  render(
    <SuggestionsSection {...sectionProps({ manifest, role, calls: { suggestions: answer } })} />,
  );
}

/** The Tags row's chips, as their text, in order. */
async function chips() {
  const row = await screen.findByRole('listitem', { name: 'Tags' });
  return within(row).getAllByRole('listitem');
}

/**
 * Every colour drawn inline in the page: each one of the page's theme colours, or a tag's colour
 * mixed into one, or none at all (a chip's buttons), so light and dark mode both follow.
 */
function expectThemeColoursOnly() {
  const colours = [...document.body.querySelectorAll<HTMLElement>('[style]')].flatMap((element) =>
    ['color', 'background', 'background-color', 'border-color']
      .map((name) => element.style.getPropertyValue(name))
      .filter((value) => value !== ''),
  );
  for (const colour of colours) {
    expect(colour).toMatch(
      /^var\(--[\w-]+\)$|^transparent$|^color-mix\(in srgb, var\(--tag-[a-z]+\) \d+%, var\(--[\w-]+\)\)$/u,
    );
  }
}

const themes = ['light', 'dark'];

describe('The Tags row of AI’s section', () => {
  it.each(themes)(
    'shows existing tags as chips in their colour and saved name, then new ones dashed with a “new” badge, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({ answer: answerWith(invoiceTags) });

      const [acme, invoice, q3] = await chips();
      expect([acme?.textContent, invoice?.textContent, q3?.textContent]).toEqual([
        'Acme',
        'invoice',
        'Q3-2026new',
      ]);
      // The app's own green and red, as its tag dots show them.
      expect(acme?.style.background).toContain('var(--tag-green)');
      expect(invoice?.style.background).toContain('var(--tag-red)');
      expect(q3?.style.borderStyle).toBe('dashed');
      expect(q3?.style.background).toBe('var(--surface)');
      expect(within(q3 as HTMLElement).getByText('new')).toBeDefined();
      expectThemeColoursOnly();
    },
  );

  it('shows no Tags row when there are no tags', async () => {
    drawn({ answer: answerWith([]) });

    await screen.findByRole('listitem', { name: 'Title' });
    expect(screen.queryByRole('listitem', { name: 'Tags' })).toBeNull();
  });

  it('shows the card for tags alone', async () => {
    drawn({ answer: answerWith([tag('invoice', 'red')], []) });

    expect((await chips()).map((chip) => chip.textContent)).toEqual(['invoice']);
  });

  it('shows a name holding HTML as plain text', async () => {
    drawn({ answer: answerWith([tag('<img src=x onerror=alert(1)>')]) });

    const [chip] = await chips();
    expect(chip?.textContent).toBe('<img src=x onerror=alert(1)>new');
    expect(document.querySelector('img')).toBeNull();
  });

  it.each(themes)('shows a Viewer the same chips, with no buttons, in %s mode', async (theme) => {
    document.documentElement.dataset['theme'] = theme;
    drawn({ answer: answerWith(invoiceTags, []) }, 'viewer');

    expect(await chips()).toHaveLength(3);
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(
      screen.getByText('People who can edit this document accept or reject suggestions.'),
    ).toBeDefined();
    expectThemeColoursOnly();
  });

  it('shows only the tags still waiting', async () => {
    const rejected = { ...tag('acme', 'green'), state: 'rejected', decidedAt: minutesAgo(1) };
    drawn({ answer: answerWith([rejected, tag('invoice', 'red')]) });

    expect((await chips()).map((chip) => chip.textContent)).toEqual(['invoice']);
  });

  it.each(themes)(
    'keeps the chips shown read-only once the document went to the trash meanwhile, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      const props = sectionProps({
        manifest,
        calls: { suggestions: { answer: answerWith(invoiceTags) } },
      });
      render(<SuggestionsSection {...props} call={trashedAtFirstDecision(props)} />);
      const title = await screen.findByRole('listitem', { name: 'Title' });

      within(title).getByRole('button', { name: 'Reject' }).click();

      expect(
        await screen.findByText('Restore the document to accept or reject suggestions.'),
      ).toBeDefined();
      expect(await chips()).toHaveLength(3);
      expect(screen.queryAllByRole('button')).toEqual([]);
      expectThemeColoursOnly();
    },
  );
});
