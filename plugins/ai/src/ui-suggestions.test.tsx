// @vitest-environment jsdom
// AI's "AI suggestions" section in a document's details, tested as a plugin author tests a
// section: drawn with `sectionProps()` and Testing Library, the `suggestions` call's answer set,
// or (once) run for real on the test environment. Each state in light and dark mode.
import {
  createTestEnvironment,
  sectionProps,
  type SetAnswer,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import { slow, upload } from '../testing/ai.js';
import ai from './index.js';
import ui from './ui.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

const SuggestionsSection = ui.sections.suggestions;

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** A `suggestions` answer: OpenAI set up, no run yet, with `changes` made to it. */
const answerWith = (changes: Record<string, unknown> = {}) => ({
  setUp: true,
  provider: 'OpenAI',
  versionNumber: 1,
  justAdded: false,
  noWordsYet: false,
  newerWords: false,
  now: { title: 'invoice-1042', description: '', tagIds: [] },
  run: null,
  suggestions: [],
  tags: [],
  ...changes,
});

const doneRun = {
  state: 'done',
  reason: null,
  versionNumber: 1,
  startedAt: minutesAgo(13),
  finishedAt: minutesAgo(12),
};

const suggestion = (kind: string, value: string, versionNumber = 1) => ({
  id: crypto.randomUUID(),
  kind,
  value,
  state: 'suggested',
  versionNumber,
  edited: false,
  decidedAt: null,
});

const shownAnswer = answerWith({
  run: doneRun,
  suggestions: [
    suggestion('title', 'Invoice #1042 from Acme Corporation'),
    suggestion('description', 'Acme Corporation invoice 1042 for 1,200.00 EUR.'),
  ],
});

/** The section drawn with the `suggestions` call answering `answer`. */
function drawn(answer: SetAnswer) {
  const props = sectionProps({ manifest, calls: { suggestions: answer } });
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

describe('AI’s “AI suggestions” section', () => {
  it.each(themes)('shows each suggestion beside the current value, in %s mode', async (theme) => {
    document.documentElement.dataset['theme'] = theme;
    drawn({ answer: shownAnswer });

    const title = await screen.findByRole('listitem', { name: 'Title' });
    expect(title.textContent).toContain('Now: invoice-1042');
    expect(screen.getByText('Invoice #1042 from Acme Corporation').tagName).toBe('STRONG');
    const description = screen.getByRole('listitem', { name: 'Description' });
    expect(description.textContent).toContain('Now: empty');
    expect(description.textContent).toContain('Acme Corporation invoice 1042 for 1,200.00 EUR.');
    expect(document.querySelector('footer')?.textContent).toContain('OpenAI · 12 minutes ago');
    expectThemeColoursOnly();
  });

  describe.each(themes)('suggestions made from an older version, in %s mode', (theme) => {
    /** Each row's text, title first. */
    const rowTexts = () => screen.getAllByRole('listitem').map((row) => row.textContent);

    it.each([
      ['an editor', 'member', 2],
      ['a Viewer', 'viewer', 0],
    ] as const)('says on each row which version made it, to %s', async (_, role, accepts) => {
      document.documentElement.dataset['theme'] = theme;
      const props = sectionProps({
        manifest,
        role,
        calls: { suggestions: { answer: { ...shownAnswer, versionNumber: 2 } } },
      });
      render(<SuggestionsSection {...props} />);

      await screen.findByRole('listitem', { name: 'Title' });
      expect(rowTexts()).toEqual([
        expect.stringContaining('Made from version 1'),
        expect.stringContaining('Made from version 1'),
      ]);
      expect(document.querySelector('footer')?.textContent).not.toContain('Made from');
      expect(screen.queryAllByRole('button', { name: 'Accept' })).toHaveLength(accepts);
      expectThemeColoursOnly();
    });

    it('marks only the rows of an older version beside the current one’s', async () => {
      document.documentElement.dataset['theme'] = theme;
      const rejected = {
        ...suggestion('title', 'Invoice #1042'),
        state: 'rejected',
        decidedAt: minutesAgo(30),
        decidedBy: { you: true, name: 'Ali Khan' },
      };
      drawn({
        answer: answerWith({
          versionNumber: 3,
          run: { ...doneRun, versionNumber: 3 },
          suggestions: [rejected, suggestion('title', 'Corrected invoice #1042', 3)],
        }),
      });

      await screen.findAllByRole('listitem', { name: 'Title' });
      expect(rowTexts()).toEqual([
        expect.stringContaining('Made from version 1'),
        expect.not.stringContaining('Made from version'),
      ]);
    });

    it('says it is working on the current version above them, which still wait', async () => {
      document.documentElement.dataset['theme'] = theme;
      const running = { ...doneRun, state: 'running', versionNumber: 2, finishedAt: null };
      drawn({ answer: { ...shownAnswer, versionNumber: 2, run: running } });

      expect((await screen.findByRole('status')).textContent).toBe('Working on it…');
      expect(rowTexts()).toEqual([
        expect.stringContaining('Made from version 1'),
        expect.stringContaining('Made from version 1'),
      ]);
      expect(screen.getAllByRole('button', { name: 'Accept' })).toHaveLength(2);
      expectThemeColoursOnly();
    });

    it('says the current version’s run failed above them, which still wait, with “Suggest again”', async () => {
      document.documentElement.dataset['theme'] = theme;
      const failed = { ...doneRun, state: 'failed', reason: 'busy', versionNumber: 2 };
      drawn({ answer: { ...shownAnswer, versionNumber: 2, run: failed } });

      expect(
        await screen.findByText('The AI provider was too busy. Try again later.'),
      ).toBeDefined();
      expect(screen.getAllByRole('button', { name: 'Accept' })).toHaveLength(2);
      expect(screen.getByRole('button', { name: 'Suggest again' })).toBeDefined();
      expectThemeColoursOnly();
    });
  });

  it('names no version while the suggestions are from the current one', async () => {
    drawn({ answer: shownAnswer });

    await screen.findByRole('listitem', { name: 'Title' });
    expect(screen.queryByText(/Made from version/u)).toBeNull();
  });

  it('shows a value holding HTML as plain text', async () => {
    const html = '<img src=x onerror="alert(1)"><b>Invoice</b>';
    drawn({ answer: answerWith({ run: doneRun, suggestions: [suggestion('title', html)] }) });

    expect((await screen.findByText(html)).textContent).toBe(html);
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('b')).toBeNull();
  });

  it.each(themes)(
    'says it is working on it while a run waits or runs, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({ answer: answerWith({ run: { ...doneRun, state: 'running', finishedAt: null } }) });

      expect((await screen.findByRole('status')).textContent).toBe('Working on it…');
      expect(screen.queryByRole('button')).toBeNull();
      expectThemeColoursOnly();
    },
  );

  it.each(themes)('says AI isn’t set up yet, and who can set it up, in %s mode', async (theme) => {
    document.documentElement.dataset['theme'] = theme;
    drawn({ answer: answerWith({ setUp: false }) });

    expect(await screen.findByText('AI isn’t set up yet.')).toBeDefined();
    expect(
      screen.getByText('An Owner or Admin can set it up in Settings → Plugins → AI.'),
    ).toBeDefined();
    expect(screen.queryByRole('button')).toBeNull();
    expectThemeColoursOnly();
  });

  it.each(themes)(
    'says quietly to a Viewer there are no suggestions yet, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      const props = sectionProps({
        manifest,
        role: 'viewer',
        calls: { suggestions: { answer: answerWith() } },
      });
      render(<SuggestionsSection {...props} />);

      expect(await screen.findByText('No suggestions for this document yet.')).toBeDefined();
      expect(screen.queryByRole('button')).toBeNull();
      expectThemeColoursOnly();
    },
  );

  /** A `suggestions` answer whose run ended `state`, for `reason`. */
  const endedAnswer = (state: string, reason: string | null = null) =>
    answerWith({ run: { ...doneRun, state, reason } });

  /** The "No words yet" line, as the section says it while waiting on OCR. */
  const noWordsYetLine =
    'The AI starts by itself when OCR reads this file. The OCR section below shows how it’s going.';

  describe.each(themes)('waiting on OCR, in %s mode', (theme) => {
    it.each([
      ['an Owner', 'owner'],
      ['a Member', 'member'],
      ['a Viewer', 'viewer'],
    ] as const)('says “No words yet” to %s, with no spinner and no button', async (_, role) => {
      document.documentElement.dataset['theme'] = theme;
      const props = sectionProps({
        manifest,
        role,
        calls: { suggestions: { answer: answerWith({ noWordsYet: true }) } },
      });
      render(<SuggestionsSection {...props} />);

      expect(await screen.findByText('No words yet.')).toBeDefined();
      expect(screen.getByText(noWordsYetLine)).toBeDefined();
      expect(document.querySelector('animate')).toBeNull();
      expect(screen.queryByRole('button')).toBeNull();
      expect(screen.queryByText('No suggestions for this document yet.')).toBeNull();
      expectThemeColoursOnly();
    });

    it('says it above an older version’s suggestions, which still wait', async () => {
      document.documentElement.dataset['theme'] = theme;
      drawn({ answer: { ...shownAnswer, versionNumber: 2, noWordsYet: true } });

      expect(await screen.findByText('No words yet.')).toBeDefined();
      expect(screen.getByRole('listitem', { name: 'Title' }).textContent).toContain(
        'Made from version 1',
      );
      expect(screen.getAllByRole('button', { name: 'Accept' })).toHaveLength(2);
      expectThemeColoursOnly();
    });
  });

  it('says AI isn’t set up before it says “No words yet”', async () => {
    drawn({ answer: answerWith({ setUp: false, noWordsYet: true }) });

    expect(await screen.findByText('AI isn’t set up yet.')).toBeDefined();
    expect(screen.queryByText('No words yet.')).toBeNull();
  });

  describe.each(themes)('a failed run, in %s mode', (theme) => {
    const fix = 'An Owner or Admin can';
    it.each([
      ['keyRefused', `Your API key was refused. ${fix} check it in Settings → Plugins → AI.`],
      ['noKey', `OpenAI needs an API key. ${fix} add it in Settings → Plugins → AI.`],
      [
        'outOfCredit',
        'Your AI account is out of credit or reached its spending limit. Top it up with your provider, then try again.',
      ],
      [
        'unknownModel',
        `The model “gpt-9” wasn’t found. ${fix} change it in Settings → Plugins → AI.`,
      ],
      [
        'wrongAddress',
        `Nothing answered at the AI server’s address. ${fix} change it in Settings → Plugins → AI.`,
      ],
      [
        'noCheckedAnswers',
        `This server or model can’t give checked answers. ${fix} pick another model in Settings → Plugins → AI.`,
      ],
      ['documentRefused', 'This document is too long for the chosen model.'],
      ['aiRefused', 'The AI declined to work on this document.'],
      ['answerCutShort', 'The AI’s answer was cut short.'],
      ['busy', 'The AI provider was too busy. Try again later.'],
      ['serverError', 'The AI provider wasn’t working. Try again later.'],
      ['unreachable', 'Couldn’t reach the AI server. Try again later.'],
      ['timedOut', 'The AI took too long to answer. Try again later.'],
      ['answerNotMatching', 'The AI kept giving answers that didn’t fit. Try again later.'],
      ['failed', 'Something went wrong. Try again later.'],
      ['turnedOff', 'Stopped when the AI plugin was turned off.'],
      ['hidden', 'This document was hidden from plugins, so nothing was sent.'],
    ])('shows %s with its message', async (reason, line) => {
      document.documentElement.dataset['theme'] = theme;
      drawn({
        answer: answerWith({ run: { ...doneRun, state: 'failed', reason, model: 'gpt-9' } }),
      });

      expect(await screen.findByText(line)).toBeDefined();
      expect(screen.queryByRole('link')).toBeNull();
      expectThemeColoursOnly();
    });
  });

  it.each(['owner', 'admin'] as const)(
    'gives an %s an “Open AI settings” link on a settings problem',
    async (role) => {
      const props = sectionProps({
        manifest,
        role,
        calls: { suggestions: { answer: endedAnswer('failed', 'keyRefused') } },
      });
      render(<SuggestionsSection {...props} />);

      const link = await screen.findByRole('link', { name: 'Open AI settings' });
      expect(link.getAttribute('href')).toBe('/settings/plugins');
      expectThemeColoursOnly();
    },
  );

  it.each(['member', 'viewer'] as const)('gives a %s no settings link', async (role) => {
    const props = sectionProps({
      manifest,
      role,
      calls: { suggestions: { answer: endedAnswer('failed', 'keyRefused') } },
    });
    render(<SuggestionsSection {...props} />);

    expect(await screen.findByText(/Your API key was refused/u)).toBeDefined();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('gives no settings link on a problem with this document only', async () => {
    const props = sectionProps({
      manifest,
      role: 'owner',
      calls: { suggestions: { answer: endedAnswer('failed', 'aiRefused') } },
    });
    render(<SuggestionsSection {...props} />);

    expect(await screen.findByText('The AI declined to work on this document.')).toBeDefined();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('says it couldn’t load the suggestions when the call fails', async () => {
    drawn({ failure: { code: 'plugin_call_failed', message: 'Boom' } });

    expect(await screen.findByText(/Couldn’t load the suggestions/u)).toBeDefined();
  });

  it('shows what the real call answers on the test environment', slow, async () => {
    await using ps = await createTestEnvironment({ plugin: ai, manifest });
    const id = await upload(ps, 'invoice-1042.pdf');
    const document = { id, title: 'invoice-1042', extension: 'pdf', folderId: null, tagIds: [] };
    render(<SuggestionsSection {...sectionProps({ env: ps, document })} />);

    expect(await screen.findByText('AI isn’t set up yet.')).toBeDefined();
  });
});
