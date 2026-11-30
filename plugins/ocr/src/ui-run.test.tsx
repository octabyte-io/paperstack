// @vitest-environment jsdom
// "Run OCR" in OCR's "OCR" section: the button people who may edit see, what it is called for each
// status, and what a press does. Most answers are set; the last test presses it for real on a read
// receipt in the test environment.
import { receiptPicture } from '@paperstack/config/test-files';
import {
  createTestEnvironment,
  sectionProps,
  type SetAnswer,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ocr from './index.js';
import manifest from '../manifest.json' with { type: 'json' };
import { expectTesseract } from '../testing/tesseract.js';
import { statusAnswer } from '../testing/ui.js';
import ui from './ui.js';

await expectTesseract();

const OcrSection = ui.sections.ocr;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const status = (changes: Record<string, unknown> = {}): SetAnswer => ({
  answer: statusAnswer(changes),
});

/** The section drawn as `role` (a Member when left out) with the calls answering `answers`. */
async function drawn(answers: Record<string, SetAnswer>, role: 'member' | 'viewer' = 'member') {
  const props = sectionProps({ manifest, role, calls: answers });
  render(<OcrSection {...props} />);
  await act(() => Promise.resolve());
  return props;
}

const runButton = () => screen.queryByRole('button', { name: /^Run OCR/ });

const runCalls = (props: ReturnType<typeof sectionProps>) =>
  props.recorded.calls.filter((call) => call.name === 'run-ocr');

describe("OCR's Run OCR button", () => {
  it.each([
    ['Not read yet', { status: 'not_read', hasText: false }, 'Run OCR'],
    ['Skipped as it has text', { status: 'skipped', reason: 'has_text' }, 'Run OCR'],
    ['Skipped with Auto OCR off', { status: 'skipped', reason: 'auto_ocr_off' }, 'Run OCR'],
    ['Done', { status: 'done' }, 'Run OCR again'],
    ['Failed', { status: 'failed', reason: 'went_wrong' }, 'Run OCR again'],
  ])('is called by its status: %s', async (_name, changes, label) => {
    await drawn({ status: status({ hasText: false, ...changes }) });

    const button = runButton();
    expect(button?.textContent).toBe(label);
    expect(button?.hasAttribute('disabled')).toBe(false);
  });

  it.each(['waiting', 'reading'])(
    'is greyed while %s, called “Run OCR” even with earlier words kept',
    async (busy) => {
      await drawn({ status: status({ status: busy, hasText: true }) });

      expect(runButton()?.hasAttribute('disabled')).toBe(true);
      expect(runButton()?.textContent).toBe('Run OCR');
    },
  );

  it('is never shown to a Viewer', async () => {
    await drawn({ status: status({ hasText: false }) }, 'viewer');

    expect(screen.getByText('Done')).toBeDefined();
    expect(runButton()).toBeNull();
  });

  it.each([
    ['too_big', 'The file is too big.'],
    ['too_many_pages', 'The file has too many pages.'],
    ['not_supported', 'OCR doesn’t read this kind of file.'],
  ])('is not shown for a file skipped as %s', async (reason, sentence) => {
    await drawn({
      status: status({ status: 'skipped', reason, canRun: false, hasText: false }),
    });

    expect(screen.getByText(sentence)).toBeDefined();
    expect(runButton()).toBeNull();
    expect(screen.queryByRole('contentinfo')).toBeNull();
  });

  it('shows Waiting at once on a press, sends one run-ocr for a double click, then refreshes', async () => {
    const props = await drawn({
      status: status({ status: 'done', hasText: false }),
      'run-ocr': status({ status: 'waiting', asked: true, hasText: false }),
    });

    fireEvent.click(runButton() as HTMLElement);
    fireEvent.click(runButton() as HTMLElement);

    expect(screen.getByText('Waiting')).toBeDefined();
    expect(runButton()?.hasAttribute('disabled')).toBe(true);
    await act(() => Promise.resolve());
    expect(runCalls(props)).toEqual([{ name: 'run-ocr', input: null }]);
    expect(props.recorded.refreshes).toBe(1);
    expect(screen.getByText('Waiting')).toBeDefined();
  });

  it('shows a refused press as an error toast and changes nothing', async () => {
    const message = 'This document does not exist or you cannot see it.';
    const props = await drawn({
      status: status({ status: 'done', hasText: false }),
      'run-ocr': { failure: { code: 'document_not_found', message } },
    });

    fireEvent.click(runButton() as HTMLElement);
    await act(() => Promise.resolve());

    expect(props.recorded.toasts).toEqual([message]);
    expect(screen.getByText('Done')).toBeDefined();
    expect(runButton()?.hasAttribute('disabled')).toBe(false);
  });

  it(
    'reads a read receipt again for real: Waiting at once, the old words kept until Done',
    { timeout: 60_000 },
    async () => {
      await using ps = await createTestEnvironment({ plugin: ocr, manifest });
      const file = new File([new Uint8Array(await receiptPicture('jpg'))], 'receipt.jpg', {
        type: 'image/jpeg',
      });
      const { id } = await ps.person.documents.upload({ body: { file } });
      await ps.settle();
      const document = { id, title: 'receipt', extension: 'image', folderId: null, tagIds: [] };
      const props = sectionProps({ env: ps, role: 'member', document });
      render(<OcrSection {...props} />);
      const box = await screen.findByRole(
        'region',
        { name: 'Words OCR read' },
        { timeout: 10_000 },
      );
      const words = box.textContent;
      const button = screen.getByRole('button', { name: 'Run OCR again' });
      expect(words).toContain('Starbucks');

      fireEvent.click(button);
      expect(screen.getByText('Waiting')).toBeDefined();
      await act(() =>
        vi.waitFor(() => {
          expect(ps.jobRuns()).toHaveLength(2);
        }),
      );
      expect(screen.getByRole('region', { name: 'Words OCR read' }).textContent).toBe(words);
      await ps.settle();

      expect(await screen.findByText('Done', {}, { timeout: 10_000 })).toBeDefined();
      expect(screen.getByRole('region', { name: 'Words OCR read' }).textContent).toContain(
        'Starbucks',
      );
      expect(runCalls(props)).toHaveLength(1);
      expect(ps.jobRuns()).toMatchObject([
        { input: { how: 'automatic' } },
        { input: { how: 'asked' }, status: 'finished' },
      ]);
    },
  );
});
