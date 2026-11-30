// @vitest-environment jsdom
// "Suggest with AI" and "Suggest again" in AI's "AI suggestions" section, tested as a plugin author
// tests a section: drawn with `sectionProps()` and Testing Library, the `suggestions` and
// `suggest` calls' answers set. A full-width button for people who may edit the document, none for
// a Viewer; a refusal is shown plainly. Each in light and dark mode.
import type { Role } from '@octabyte-io/paperstack-plugin-sdk';
import { sectionProps, type SetAnswer } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import ui from './ui.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

const SuggestionsSection = ui.sections.suggestions;

/** A `suggestions` answer: OpenAI set up, no run yet, with `changes` made to it. */
const answerWith = (changes: Record<string, unknown> = {}) => ({
  setUp: true,
  provider: 'OpenAI',
  versionNumber: 3,
  justAdded: false,
  noWordsYet: false,
  newerWords: false,
  now: { title: 'invoice-1042', description: '', tagIds: [] },
  run: null,
  suggestions: [],
  tags: [],
  ...changes,
});

/** A run of version 3 in `state`, for `reason`. */
const runIn = (state: string, reason: string | null = null) => ({
  state,
  reason,
  versionNumber: 3,
  startedAt: new Date(Date.now() - 60_000).toISOString(),
  finishedAt: state === 'waiting' ? null : new Date().toISOString(),
});

/** The section drawn as a `role` (a Member when left out), its calls answering `calls`. */
function drawn(
  suggestions: SetAnswer,
  { role, suggest }: { role?: Role; suggest?: SetAnswer } = {},
) {
  const props = sectionProps({
    manifest,
    ...(role === undefined ? {} : { role }),
    calls: { suggestions, ...(suggest === undefined ? {} : { suggest }) },
  });
  render(<SuggestionsSection {...props} />);
  return props;
}

const themes = ['light', 'dark'];

/** Every colour drawn inline in the page: each must be one of the page's theme colours. */
function expectThemeColoursOnly() {
  const colours = [...document.body.querySelectorAll<HTMLElement>('[style]')].flatMap((element) =>
    ['color', 'background', 'background-color', 'border-color']
      .map((name) => element.style.getPropertyValue(name))
      .filter((value) => value !== ''),
  );
  for (const colour of colours) expect(colour).toMatch(/^var\(--[\w-]+\)$/u);
}

describe('“Suggest with AI” in the “AI suggestions” section', () => {
  it.each(themes)(
    'gives an editor a full-width button on a document with no run, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({ answer: answerWith() });

      const button = await screen.findByRole('button', { name: 'Suggest with AI' });
      expect(button.style.width).toBe('100%');
      expect(screen.queryByText('No suggestions for this document yet.')).toBeNull();
      expectThemeColoursOnly();
    },
  );

  it.each(themes)('gives a Viewer no button, only the quiet line, in %s mode', async (theme) => {
    document.documentElement.dataset['theme'] = theme;
    drawn({ answer: answerWith() }, { role: 'viewer' });

    expect(await screen.findByText('No suggestions for this document yet.')).toBeDefined();
    expect(screen.queryByRole('button')).toBeNull();
    expectThemeColoursOnly();
  });

  it.each(themes)(
    'offers “Suggest again” under a failed run’s reason, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({ answer: answerWith({ run: runIn('failed', 'keyRefused') }) });

      expect(
        await screen.findByText(
          'Your API key was refused. An Owner or Admin can check it in Settings → Plugins → AI.',
        ),
      ).toBeDefined();
      expect(screen.getByRole('button', { name: 'Suggest again' }).style.width).toBe('100%');
      expectThemeColoursOnly();
    },
  );

  it('offers “Suggest again” after a run stopped by turning AI off', async () => {
    drawn({ answer: answerWith({ run: runIn('failed', 'turnedOff') }) });

    expect(await screen.findByText('Stopped when the AI plugin was turned off.')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Suggest again' })).toBeDefined();
  });

  it('offers “Suggest again” after a run skipped in the trash', async () => {
    drawn({ answer: answerWith({ run: runIn('skipped') }) });

    expect(await screen.findByRole('button', { name: 'Suggest again' })).toBeDefined();
  });

  it('gives a Viewer no “Suggest again” after a failed run', async () => {
    drawn({ answer: answerWith({ run: runIn('failed', 'busy') }) }, { role: 'viewer' });

    expect(await screen.findByText(/The AI provider was too busy/u)).toBeDefined();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    ['AI isn’t set up', answerWith({ setUp: false })],
    ['a run is waiting', answerWith({ run: runIn('waiting') })],
    ['a run is running', answerWith({ run: runIn('running') })],
  ])('offers no button while %s', async (_, answer) => {
    drawn({ answer });

    await screen.findAllByText(/./u);
    expect(screen.queryByRole('button', { name: /^Suggest/u })).toBeNull();
  });

  it('runs Suggest on a press and shows “Working on it…” at once', async () => {
    const props = drawn(
      { answer: answerWith() },
      { suggest: { answer: answerWith({ run: runIn('waiting') }) } },
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Suggest with AI' }));

    expect((await screen.findByRole('status')).textContent).toBe('Working on it…');
    expect(props.recorded.calls.filter(({ name }) => name === 'suggest')).toEqual([
      { name: 'suggest', input: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } },
    ]);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each(themes)('shows a refusal plainly, keeping the button, in %s mode', async (theme) => {
    document.documentElement.dataset['theme'] = theme;
    const sentence = 'This file has no words to work from.';
    drawn(
      { answer: answerWith() },
      { suggest: { failure: { code: 'plugin_call_failed', message: sentence } } },
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Suggest with AI' }));

    expect(await screen.findByText(sentence)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Suggest with AI' })).toBeDefined();
    expectThemeColoursOnly();
  });
});

describe('“Suggest again” above suggestions that wait', () => {
  const waitingTitle = 'Invoice 1042 from Acme Corporation';
  /** A `suggestions` answer on version 3 with its done run's waiting title, the run with `run`. */
  const withSuggestions = (run: Record<string, unknown> = runIn('done')) =>
    answerWith({
      run,
      suggestions: [
        {
          id: crypto.randomUUID(),
          kind: 'title',
          value: waitingTitle,
          state: 'suggested',
          versionNumber: 3,
          edited: false,
          decidedAt: null,
          decidedBy: null,
        },
      ],
    });

  it.each(themes)('gives an editor a full-width “Suggest again”, in %s mode', async (theme) => {
    document.documentElement.dataset['theme'] = theme;
    drawn({ answer: withSuggestions() });

    expect(await screen.findByText(waitingTitle)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Suggest again' }).style.width).toBe('100%');
    expect(screen.queryByRole('button', { name: 'Suggest with AI' })).toBeNull();
    expectThemeColoursOnly();
  });

  it('gives a Viewer no button', async () => {
    drawn({ answer: withSuggestions() }, { role: 'viewer' });

    expect(await screen.findByText(waitingTitle)).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Suggest/u })).toBeNull();
  });

  it.each(['waiting', 'running'])(
    'offers no button while the new run is %s, the waiting suggestions still shown',
    async (state) => {
      drawn({ answer: withSuggestions(runIn(state)) });

      expect(await screen.findByText('Working on it…')).toBeDefined();
      expect(screen.getByText(waitingTitle)).toBeDefined();
      expect(screen.queryByRole('button', { name: /^Suggest/u })).toBeNull();
    },
  );

  it('runs Suggest on a press, keeping the waiting suggestions shown under “Working on it…”', async () => {
    const props = drawn(
      { answer: withSuggestions() },
      { suggest: { answer: withSuggestions(runIn('waiting')) } },
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Suggest again' }));

    expect(await screen.findByText('Working on it…')).toBeDefined();
    expect(screen.getByText(waitingTitle)).toBeDefined();
    expect(props.recorded.calls.filter(({ name }) => name === 'suggest')).toHaveLength(1);
  });
});

describe('who started the run, in the card’s footer', () => {
  /** The card's footer drawn for a done run with `started` set on it. */
  async function footerFor(started: Record<string, unknown>) {
    drawn({
      answer: answerWith({
        run: { ...runIn('done'), ...started },
        suggestions: [
          {
            id: crypto.randomUUID(),
            kind: 'title',
            value: 'Invoice 1042',
            state: 'suggested',
            versionNumber: 3,
            edited: false,
            decidedAt: null,
            decidedBy: null,
          },
        ],
      }),
    });
    await screen.findByText('Invoice 1042');
    return document.querySelector('footer')?.textContent;
  }

  it.each(themes)('says “asked by” and the name of who pressed it, in %s mode', async (theme) => {
    document.documentElement.dataset['theme'] = theme;
    expect(
      await footerFor({ startedHow: 'asked', askedBy: { you: false, name: 'Sara Khan' } }),
    ).toMatch(/^OpenAI · asked by Sara Khan · /u);
    expectThemeColoursOnly();
  });

  it('says “asked by you” to who pressed it', async () => {
    expect(
      await footerFor({ startedHow: 'asked', askedBy: { you: true, name: 'Sara Khan' } }),
    ).toMatch(/^OpenAI · asked by you · /u);
  });

  it('says “on upload” for a run that started by itself', async () => {
    expect(await footerFor({ startedHow: 'upload', askedBy: null })).toMatch(
      /^OpenAI · on upload · /u,
    );
  });
});

describe('newer words in the “AI suggestions” section', () => {
  const line = 'More words were read since these suggestions were made.';
  const newerAnswer = answerWith({
    newerWords: true,
    run: runIn('done'),
    suggestions: [
      {
        id: crypto.randomUUID(),
        kind: 'title',
        value: 'Invoice INV-2041 from Northwind Supplies',
        state: 'suggested',
        versionNumber: 3,
        edited: false,
        decidedAt: null,
        decidedBy: null,
      },
    ],
  });

  it.each(themes)(
    'tells an editor, above the suggestions, with “Suggest again”, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({ answer: newerAnswer });

      expect(await screen.findByText(line)).toBeDefined();
      const button = screen.getByRole('button', { name: 'Suggest again' });
      expect(button.style.width).toBe('100%');
      expect(screen.getByText('Invoice INV-2041 from Northwind Supplies')).toBeDefined();
      expectThemeColoursOnly();
    },
  );

  it.each(themes)('tells a Viewer nothing and gives no button, in %s mode', async (theme) => {
    document.documentElement.dataset['theme'] = theme;
    drawn({ answer: newerAnswer }, { role: 'viewer' });

    expect(await screen.findByText('Invoice INV-2041 from Northwind Supplies')).toBeDefined();
    expect(screen.queryByText(line)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Suggest/u })).toBeNull();
    expectThemeColoursOnly();
  });

  it('tells an editor on a done run that kept no suggestions', async () => {
    drawn({ answer: answerWith({ newerWords: true, run: runIn('done') }) });

    expect(await screen.findByText(line)).toBeDefined();
    expect(screen.getAllByRole('button', { name: 'Suggest again' })).toHaveLength(1);
  });

  it('runs Suggest on “Suggest again” and shows “Working on it…”, the line gone', async () => {
    const props = drawn(
      { answer: newerAnswer },
      { suggest: { answer: { ...newerAnswer, newerWords: false, run: runIn('waiting') } } },
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Suggest again' }));

    expect(await screen.findByText('Working on it…')).toBeDefined();
    expect(screen.queryByText(line)).toBeNull();
    expect(props.recorded.calls.filter(({ name }) => name === 'suggest')).toEqual([
      { name: 'suggest', input: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } },
    ]);
  });
});

describe('“Suggest” above an older version’s suggestions', () => {
  const olderTitle = 'Invoice 1042 from Acme Corporation';
  /** A `suggestions` answer on version 3 with version 2's waiting title, its run `run`. */
  const olderAnswer = (run: Record<string, unknown>) =>
    answerWith({
      run,
      suggestions: [
        {
          id: crypto.randomUUID(),
          kind: 'title',
          value: olderTitle,
          state: 'suggested',
          versionNumber: 2,
          edited: false,
          decidedAt: null,
          decidedBy: null,
        },
      ],
    });

  it.each(themes)(
    'gives an editor “Suggest again” when version 3 has no run of its own, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({ answer: olderAnswer({ ...runIn('done'), versionNumber: 2 }) });

      expect(await screen.findByText(olderTitle)).toBeDefined();
      expect(screen.getByRole('button', { name: 'Suggest again' }).style.width).toBe('100%');
      expectThemeColoursOnly();
    },
  );

  it('gives an editor “Suggest again” under version 3’s failed run’s reason', async () => {
    drawn({ answer: olderAnswer(runIn('failed', 'keyRefused')) });

    expect(
      await screen.findByText(
        'Your API key was refused. An Owner or Admin can check it in Settings → Plugins → AI.',
      ),
    ).toBeDefined();
    expect(screen.getByText(olderTitle)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Suggest again' })).toBeDefined();
  });

  it('gives an editor “Suggest again” after version 3’s run was skipped', async () => {
    drawn({ answer: olderAnswer(runIn('skipped')) });

    expect(await screen.findByText(olderTitle)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Suggest again' })).toBeDefined();
  });

  it('gives a Viewer no button', async () => {
    drawn({ answer: olderAnswer(runIn('failed', 'keyRefused')) }, { role: 'viewer' });

    expect(await screen.findByText(olderTitle)).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Suggest/u })).toBeNull();
  });
});
