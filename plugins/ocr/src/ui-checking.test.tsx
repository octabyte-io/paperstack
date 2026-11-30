// @vitest-environment jsdom
// How OCR's "OCR" section keeps up while a read goes on: it asks the `status` call again every 3
// seconds while Waiting or Reading…, pauses while the tab is hidden, and handles failed checks
// quietly. Fake timers stand in for the waits; each answer is set, and changed as the read goes on.
import { sectionProps, type SetAnswer } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import { statusAnswer } from '../testing/ui.js';
import ui from './ui.js';

const OcrSection = ui.sections.ocr;

let tab: DocumentVisibilityState = 'visible';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  tab = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => tab });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** The section drawn with `answers`, a record each check reads its answer from as it is then. */
function drawn(answers: Record<string, SetAnswer>) {
  const props = sectionProps({ manifest, calls: answers });
  render(<OcrSection {...props} />);
  return props;
}

/** Lets `ms` pass, and every check it starts answer. */
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const status = (changes: Record<string, unknown>): SetAnswer => ({
  answer: statusAnswer(changes),
});

const failure: SetAnswer = {
  failure: { code: 'plugin_call_timed_out', message: 'OCR took too long to answer' },
};

const checks = (props: ReturnType<typeof sectionProps>) => props.recorded.calls.length;

describe("OCR's OCR section keeps up", () => {
  it('checks every 3 seconds while Waiting and Reading…, and stops at Done', async () => {
    const answers: Record<string, SetAnswer> = { status: status({ status: 'waiting' }) };
    const props = drawn(answers);
    await pass(0);
    expect(screen.getByText('Waiting')).toBeDefined();

    answers.status = status({ status: 'reading' });
    await pass(2_999);
    expect(checks(props)).toBe(1);
    await pass(1);
    expect(screen.getByText('Reading…')).toBeDefined();

    answers.status = status({ status: 'done' });
    await pass(3_000);
    expect(screen.getByText('Done')).toBeDefined();
    await pass(30_000);
    expect(checks(props)).toBe(3);
    expect(props.recorded.calls).toEqual(Array(3).fill({ name: 'status', input: null }));
  });

  it.each([
    ['failed', { status: 'failed', reason: 'went_wrong' }],
    ['skipped', { status: 'skipped', reason: 'has_text' }],
    ['not_read', { status: 'not_read' }],
    ['done', { status: 'done' }],
  ])('checks no more once it is %s', async (_name, changes) => {
    const props = drawn({ status: status(changes) });
    await pass(0);

    await pass(30_000);

    expect(checks(props)).toBe(1);
  });

  it('keeps checking a version just added while it is Not read yet, until OCR has it', async () => {
    const answers: Record<string, SetAnswer> = {
      status: status({ status: 'not_read', justAdded: true }),
    };
    const props = drawn(answers);
    await pass(0);
    expect(screen.getByText('Not read yet')).toBeDefined();

    await pass(3_000);
    expect(checks(props)).toBe(2);
    answers.status = status({ status: 'waiting' });
    await pass(3_000);
    expect(screen.getByText('Waiting')).toBeDefined();
  });

  it('stops at Not read yet once the version is no longer just added', async () => {
    const answers: Record<string, SetAnswer> = {
      status: status({ status: 'not_read', justAdded: true }),
    };
    const props = drawn(answers);
    await pass(0);
    answers.status = status({ status: 'not_read', justAdded: false });

    await pass(30_000);

    expect(checks(props)).toBe(2);
  });

  it('pauses while the tab is hidden, and checks at once on coming back', async () => {
    const props = drawn({ status: status({ status: 'reading' }) });
    await pass(0);

    tab = 'hidden';
    fireEvent(document, new Event('visibilitychange'));
    await pass(60_000);
    expect(checks(props)).toBe(1);

    tab = 'visible';
    fireEvent(document, new Event('visibilitychange'));
    await pass(0);
    expect(checks(props)).toBe(2);
    await pass(3_000);
    expect(checks(props)).toBe(3);
  });

  it('starts over for a new document, showing only its own status', async () => {
    const answers: Record<string, SetAnswer> = { status: status({ status: 'done' }) };
    const props = sectionProps({ manifest, calls: answers });
    const { rerender } = render(<OcrSection {...props} />);
    await pass(0);
    expect(screen.getByText('Done')).toBeDefined();

    answers.status = status({ versionNumber: 2, status: 'not_read' });
    rerender(<OcrSection {...props} document={{ ...props.document, title: 'receipt-2' }} />);
    await pass(0);

    expect(screen.getByText('Not read yet')).toBeDefined();
    expect(screen.queryByText('Done')).toBeNull();
  });
});

describe("OCR's OCR section when a check fails", () => {
  it('says so at once when the first check fails, and “Try again” checks again', async () => {
    const answers: Record<string, SetAnswer> = { status: failure };
    const props = drawn(answers);
    await pass(0);
    expect(screen.getByText('Couldn’t load OCR status.')).toBeDefined();
    await pass(30_000);
    expect(checks(props)).toBe(1);

    answers.status = status({ status: 'done' });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await pass(0);

    expect(screen.getByText('Done')).toBeDefined();
    expect(screen.queryByText('Couldn’t load OCR status.')).toBeNull();
  });

  it('keeps the last status through one or two failed checks, and says so after three', async () => {
    const answers: Record<string, SetAnswer> = { status: status({ status: 'reading' }) };
    drawn(answers);
    await pass(0);

    answers.status = failure;
    await pass(6_000);
    expect(screen.getByText('Reading…')).toBeDefined();
    expect(screen.queryByText('Couldn’t load OCR status.')).toBeNull();

    await pass(3_000);
    expect(screen.getByText('Reading…')).toBeDefined();
    expect(screen.getByText('Couldn’t load OCR status.')).toBeDefined();

    answers.status = status({ status: 'done' });
    await pass(3_000);
    expect(screen.getByText('Done')).toBeDefined();
    expect(screen.queryByText('Couldn’t load OCR status.')).toBeNull();
  });
});
