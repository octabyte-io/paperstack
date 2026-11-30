// @vitest-environment jsdom
// The words OCR read, in OCR's "OCR" section: shown whole in a scrolling box, copied with "Copy
// text", read through the section's `api` only when the status turns Done or on open when words
// are kept. The section runs in one test environment with a real read receipt; texts hard to get
// for real (cut, very long, failing) are set on `api.documents.getText`, which also counts reads.
import { receiptPicture } from '@paperstack/config/test-files';
import {
  createTestEnvironment,
  sectionProps,
  type SetAnswer,
  type TestEnvironment,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import ocr from './index.js';
import manifest from '../manifest.json' with { type: 'json' };
import { expectTesseract } from '../testing/tesseract.js';
import { statusAnswer } from '../testing/ui.js';
import ui from './ui.js';

await expectTesseract();

const OcrSection = ui.sections.ocr;

let ps: TestEnvironment;
let receipt: { id: string; title: string; extension: string; folderId: null; tagIds: string[] };
/** The words OCR kept for the receipt, as the api gives them. */
let receiptText: string;

beforeAll(async () => {
  ps = await createTestEnvironment({ plugin: ocr, manifest });
  const file = new File([new Uint8Array(await receiptPicture('jpg'))], 'receipt.jpg', {
    type: 'image/jpeg',
  });
  const { id } = await ps.person.documents.upload({ body: { file } });
  await ps.settle();
  receipt = { id, title: 'receipt', extension: 'image', folderId: null, tagIds: [] };
  const { pluginTexts } = await ps.person.documents.getText({ path: { id } });
  receiptText = pluginTexts.find(({ plugin }) => plugin === 'ocr')?.text ?? '';
}, 60_000);

afterAll(() => ps.close());

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** The section's props on the receipt, its `status` call set to `answers` when given. */
function propsOf(options: { role?: 'member' | 'viewer'; status?: Record<string, SetAnswer> }) {
  const props = sectionProps({
    env: ps,
    document: receipt,
    role: options.role ?? 'member',
    ...(options.status && { calls: options.status }),
  });
  return { props, getText: vi.spyOn(props.api.documents, 'getText') };
}

/** What `documents.getText` answers when OCR kept `text`, saved at `savedAt`. */
const wordsAnswer = (text: string, cut = false, savedAt = '2026-03-03T10:00:00.000Z') => ({
  versionNumber: 1,
  state: 'read' as const,
  text: '',
  cut: false,
  pluginTexts: [{ plugin: 'ocr', text, cut, savedAt }],
});

const status = (changes: Record<string, unknown>): SetAnswer => ({
  answer: statusAnswer(changes),
});

const textBox = () => screen.findByRole('region', { name: 'Words OCR read' });

describe("OCR's OCR section shows the words OCR read", { timeout: 30_000 }, () => {
  it('shows the read receipt’s whole text, with its line breaks, in a focusable labelled box', async () => {
    const { props } = propsOf({});

    render(<OcrSection {...props} />);

    const box = await textBox();
    expect(receiptText).toContain('Starbucks');
    expect(receiptText).toContain('\n');
    expect(box.textContent).toBe(receiptText);
    expect(box.tabIndex).toBe(0);
    expect(screen.queryByText('Only the first part of the text was kept')).toBeNull();
  });

  it('copies the whole text with “Copy text”, which says “Copied”', async () => {
    const { props } = propsOf({ role: 'viewer' });
    render(<OcrSection {...props} />);
    await textBox();

    fireEvent.click(screen.getByRole('button', { name: 'Copy text' }));

    expect(props.recorded.copies).toEqual([receiptText]);
    expect(props.recorded.toasts).toEqual(['Copied']);
  });

  it('gives a Viewer with text only “Copy text”', async () => {
    const { props } = propsOf({ role: 'viewer' });
    render(<OcrSection {...props} />);
    await textBox();

    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Copy text',
    ]);
  });

  it('shows Done “No words found” with no box and no Copy, reading no words', async () => {
    const { props, getText } = propsOf({ status: { status: status({ hasText: false }) } });

    render(<OcrSection {...props} />);

    expect(await screen.findByText('Done')).toBeDefined();
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy text' })).toBeNull();
    expect(getText).not.toHaveBeenCalled();
  });

  it('gives a Viewer without text no footer', async () => {
    const answer = status({ status: 'not_read', hasText: false });
    const { props } = propsOf({ role: 'viewer', status: { status: answer } });

    const { container } = render(<OcrSection {...props} />);

    expect(await screen.findByText('Not read yet')).toBeDefined();
    expect(container.querySelector('footer')).toBeNull();
  });

  it('shows a cut text with the cut line, and copies everything that was kept', async () => {
    const { props, getText } = propsOf({});
    getText.mockResolvedValue(wordsAnswer('Total 4.50\nThank you', true));

    render(<OcrSection {...props} />);

    expect((await textBox()).textContent).toBe('Total 4.50\nThank you');
    expect(screen.getByText('Only the first part of the text was kept')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Copy text' }));
    expect(props.recorded.copies).toEqual(['Total 4.50\nThank you']);
  });

  it('shows and copies the text of a scan of hundreds of pages whole', async () => {
    const page = `${'Lorem ipsum dolor sit amet. '.repeat(100)}\n`;
    const text = page.repeat(350);
    const { props, getText } = propsOf({});
    getText.mockResolvedValue(wordsAnswer(text));

    render(<OcrSection {...props} />);

    expect((await textBox()).textContent).toBe(text);
    fireEvent.click(screen.getByRole('button', { name: 'Copy text' }));
    expect(props.recorded.copies).toEqual([text]);
  });

  it('shows the kept words under Failed, with when they were read', async () => {
    const failed = status({ status: 'failed', reason: 'took_too_long', hasText: true });
    const { props, getText } = propsOf({ status: { status: failed } });
    getText.mockResolvedValue(wordsAnswer('Total 4.50'));

    render(<OcrSection {...props} />);

    expect((await textBox()).textContent).toBe('Total 4.50');
    expect(screen.getByRole('alert').textContent).toBe(
      'FailedReading took too long.Showing the text from the last read, Mar 3, 2026',
    );
  });

  it('shows “Couldn’t load the text.” under the status, and “Try again” reloads the words', async () => {
    const { props, getText } = propsOf({});
    getText.mockRejectedValueOnce(new Error('offline'));
    getText.mockResolvedValue(wordsAnswer('Total 4.50'));
    render(<OcrSection {...props} />);

    expect(await screen.findByText('Couldn’t load the text.')).toBeDefined();
    expect(screen.getByText('Done')).toBeDefined();
    expect(screen.queryByRole('region')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect((await textBox()).textContent).toBe('Total 4.50');
    expect(screen.queryByText('Couldn’t load the text.')).toBeNull();
    expect(getText).toHaveBeenCalledTimes(2);
  });
});

describe('when OCR’s section reads the words', () => {
  /** Lets `ms` pass, and every check and read it starts answer. */
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it('reads them once when the status turns Done, never on each check', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const answers = { status: status({ status: 'waiting', hasText: false }) };
    const { props, getText } = propsOf({ status: answers });
    getText.mockResolvedValue(wordsAnswer('Total 4.50'));
    render(<OcrSection {...props} />);
    await pass(0);

    answers.status = status({ status: 'reading', hasText: false });
    await pass(9_000);
    expect(getText).not.toHaveBeenCalled();

    answers.status = status({ status: 'done' });
    await pass(3_000);
    expect(screen.getByRole('region', { name: 'Words OCR read' }).textContent).toBe('Total 4.50');
    expect(getText).toHaveBeenCalledTimes(1);
    expect(getText).toHaveBeenCalledWith({ path: { id: receipt.id } });
  });

  it('reads them once on open when words are kept, keeps them while reading again, and swaps them at the next Done', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const answers = { status: status({ status: 'waiting', hasText: true }) };
    const { props, getText } = propsOf({ status: answers });
    getText.mockResolvedValueOnce(wordsAnswer('Old words'));
    getText.mockResolvedValue(wordsAnswer('New words'));
    render(<OcrSection {...props} />);
    await pass(0);
    expect(screen.getByRole('region', { name: 'Words OCR read' }).textContent).toBe('Old words');

    answers.status = status({ status: 'reading', hasText: true });
    await pass(9_000);
    expect(screen.getByText('Reading…')).toBeDefined();
    expect(screen.getByRole('region', { name: 'Words OCR read' }).textContent).toBe('Old words');
    expect(screen.getByRole('button', { name: 'Copy text' })).toBeDefined();
    expect(getText).toHaveBeenCalledTimes(1);

    answers.status = status({ status: 'done' });
    await pass(3_000);
    expect(screen.getByRole('region', { name: 'Words OCR read' }).textContent).toBe('New words');
    expect(getText).toHaveBeenCalledTimes(2);
  });

  it('reads them once on open at Done, and no more', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { props, getText } = propsOf({ status: { status: status({}) } });
    getText.mockResolvedValue(wordsAnswer('Total 4.50'));
    render(<OcrSection {...props} />);

    await pass(30_000);

    expect(getText).toHaveBeenCalledTimes(1);
  });
});
