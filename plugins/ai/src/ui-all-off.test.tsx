// @vitest-environment jsdom
// AI with all four features Off, as its sections draw it, tested as a plugin author tests a
// section: drawn with `sectionProps()` and Testing Library, the calls' answers set. The "AI
// suggestions" section says so with no "Suggest with AI" button, also above earlier suggestions,
// and the "Connection" box's status line says the AI does nothing. In light and dark mode.
import { sectionProps, type SetAnswer } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import ui from './ui.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

/** A `suggestions` answer with all four features Off, no run, with `changes` made to it. */
const allOffAnswer = (changes: Record<string, unknown> = {}) => ({
  setUp: true,
  allOff: true,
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

/** The "AI suggestions" section drawn for an editor, its `suggestions` call answering `suggestions`. */
function drawnSection(suggestions: SetAnswer) {
  const SuggestionsSection = ui.sections.suggestions;
  render(<SuggestionsSection {...sectionProps({ manifest, calls: { suggestions } })} />);
}

describe('The “AI suggestions” section with all four features Off', () => {
  it('says so, with no “Suggest with AI” button, even while AI isn’t set up', async () => {
    drawnSection({ answer: allOffAnswer({ setUp: false }) });

    expect(await screen.findByText('All AI features are off.')).toBeDefined();
    expect(
      screen.getByText('An Owner or Admin can turn them on in Settings → Plugins → AI.'),
    ).toBeDefined();
    expect(screen.queryByText('AI isn’t set up yet.')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each(['light', 'dark'])(
    'says so above earlier suggestions too, offering no “Suggest again”, in %s mode',
    async (theme) => {
      document.documentElement.dataset['theme'] = theme;
      drawnSection({
        answer: allOffAnswer({
          run: {
            state: 'failed',
            reason: 'busy',
            versionNumber: 1,
            startedAt: new Date().toISOString(),
            finishedAt: new Date().toISOString(),
          },
          suggestions: [
            {
              id: crypto.randomUUID(),
              kind: 'title',
              value: 'Invoice 1042',
              state: 'suggested',
              versionNumber: 1,
              edited: false,
              decidedAt: null,
              decidedBy: null,
            },
          ],
        }),
      });

      const suggestion = await screen.findByText('Invoice 1042');
      const off = screen.getByText('All AI features are off.');
      expect(
        screen.getByText('An Owner or Admin can turn them on in Settings → Plugins → AI.'),
      ).toBeDefined();
      expect(
        off.compareDocumentPosition(suggestion) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.queryByText('The AI provider was too busy. Try again later.')).toBeNull();
      expect(screen.queryByRole('button', { name: /^Suggest/u })).toBeNull();
    },
  );
});

describe('The “Connection” box with all four features Off', () => {
  it('says the AI does nothing, still offering Test connection', async () => {
    const ConnectionSection = ui.settingsSections.connection;
    const answer = {
      setUp: true,
      provider: 'openai',
      model: 'gpt-6-luna',
      missing: null,
      allOff: true,
    };
    render(
      <ConnectionSection
        {...sectionProps({ point: 'settings', manifest, calls: { connection: { answer } } })}
      />,
    );

    expect((await screen.findByRole('status')).textContent).toBe(
      'All four features are Off, so the AI does nothing.',
    );
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeDefined();
  });
});
