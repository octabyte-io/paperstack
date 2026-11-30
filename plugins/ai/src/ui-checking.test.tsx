// @vitest-environment jsdom
// How AI's "AI suggestions" section keeps up on its own: it asks the `suggestions` call again
// every 3 seconds while a run is going or may still start, including while the current version has
// no words yet (OCR may read it at any moment, as after "Run OCR" in the OCR section), and stops
// once there is nothing left to wait for. Fake timers stand in for the waits; the call's answer is
// set, and changed as OCR and the run go on.
import { sectionProps, type SetAnswer } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import ui from './ui.js';

const SuggestionsSection = ui.sections.suggestions;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** A `suggestions` answer for an older photo with AI set up and no run, with `changes` made to it. */
const suggestionsWith = (changes: Record<string, unknown> = {}): SetAnswer => ({
  answer: {
    setUp: true,
    provider: 'OpenAI',
    versionNumber: 1,
    justAdded: false,
    noWordsYet: false,
    newerWords: false,
    now: { title: 'Invoice photo', description: '', tagIds: [] },
    run: null,
    suggestions: [],
    tags: [],
    ...changes,
  },
});

const runIn = (state: string) => ({
  state,
  reason: null,
  versionNumber: 1,
  startedAt: '2026-11-04T09:00:00.000Z',
  finishedAt: state === 'done' ? '2026-11-04T09:00:03.000Z' : null,
});

const titleSuggestion = {
  id: '6f1d0c52-5b9e-4c8e-9d0a-3c1f2b7e8a90',
  kind: 'title',
  value: 'Invoice INV-2041 from Northwind Supplies',
  state: 'suggested',
  versionNumber: 1,
  edited: false,
  decidedAt: null,
  decidedBy: null,
};

/** Lets `ms` pass, and every check it starts answer. */
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** The section drawn as a Viewer, who gets no button, its calls read from `calls` as they are then. */
function drawn(calls: Record<string, SetAnswer>) {
  const props = sectionProps({ manifest, role: 'viewer', calls });
  render(<SuggestionsSection {...props} />);
  return props;
}

describe('AI’s “AI suggestions” section keeps up', () => {
  it('keeps checking while there are no words yet, through “Working on it…” to the suggestions', async () => {
    const calls: Record<string, SetAnswer> = { suggestions: suggestionsWith({ noWordsYet: true }) };
    const props = drawn(calls);
    await pass(0);
    expect(screen.getByText('No words yet.')).toBeDefined();

    // Still none a minute later, nobody having run OCR: it goes on waiting.
    await pass(60_000);
    expect(screen.getByText('No words yet.')).toBeDefined();
    expect(props.recorded.calls.length).toBe(21);

    // OCR read it, and AI started by itself.
    calls['suggestions'] = suggestionsWith({ run: runIn('running') });
    await pass(3_000);
    expect(screen.getByRole('status').textContent).toBe('Working on it…');

    calls['suggestions'] = suggestionsWith({ run: runIn('done'), suggestions: [titleSuggestion] });
    await pass(3_000);
    expect(screen.getByText(titleSuggestion.value)).toBeDefined();
    const checks = props.recorded.calls.length;
    await pass(30_000);
    expect(props.recorded.calls.length).toBe(checks);
  });

  it('checks an older document with its words and no run only once', async () => {
    const props = drawn({ suggestions: suggestionsWith() });
    await pass(0);

    await pass(30_000);

    expect(props.recorded.calls).toEqual([
      {
        name: 'suggestions',
        input: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
      },
    ]);
  });
});
