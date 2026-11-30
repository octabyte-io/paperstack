// @vitest-environment jsdom
// OCR's "OCR" section, tested as a plugin author tests theirs: drawn with `sectionProps()` and
// Testing Library. Given the test environment, its `status` call runs OCR's real call against a
// real read; states hard to reach for real get their answer set.
import { receiptPicture } from '@paperstack/config/test-files';
import {
  createTestEnvironment,
  sectionProps,
  type TestEnvironment,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ocr from './index.js';
import manifest from '../manifest.json' with { type: 'json' };
import { expectTesseract } from '../testing/tesseract.js';
import { answered, statusAnswer } from '../testing/ui.js';
import ui from './ui.js';

await expectTesseract();

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// PGlite starts slowly, and a real read takes a second or so.
const slow = { timeout: 60_000 };

const OcrSection = ui.sections.ocr;

/** `receipt.jpg` uploaded and read, as the section's document snapshot. */
async function readReceipt(ps: TestEnvironment) {
  const file = new File([new Uint8Array(await receiptPicture('jpg'))], 'receipt.jpg', {
    type: 'image/jpeg',
  });
  const { id } = await ps.person.documents.upload({ body: { file } });
  await ps.settle();
  return { id, title: 'receipt', extension: 'image', folderId: null, tagIds: [] };
}

/** The status line's text: the pill and its detail. */
const lineText = () =>
  screen.getByText(/^(Not read yet|Waiting|Reading…|Done|Skipped)$/).parentElement?.textContent;

describe("OCR's OCR section", slow, () => {
  it('shows a Viewer the read receipt as Done, in English, read just now', async () => {
    await using ps = await createTestEnvironment({ plugin: ocr, manifest });
    const document = await readReceipt(ps);

    render(<OcrSection {...sectionProps({ env: ps, role: 'viewer', document })} />);

    expect(screen.getByLabelText('Loading')).toBeDefined();
    expect(await screen.findByText('Done', {}, { timeout: 10_000 })).toBeDefined();
    expect(lineText()).toBe('DoneEnglish · now');
  });

  it.each([
    ['not_read', 'Not read yet'],
    ['waiting', 'Waiting'],
    ['reading', 'Reading…'],
  ] as const)('shows %s as its pill alone', async (status, word) => {
    render(<OcrSection {...sectionProps(answered(statusAnswer({ status })))} />);

    expect(await screen.findByText(word)).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows Done with its languages, pages and time, the exact time on hover', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-03T10:02:00Z') });
    const done = { languages: ['eng', 'deu'], pages: 12, finishedAt: '2026-03-03T10:00:00Z' };

    render(<OcrSection {...sectionProps(answered(statusAnswer(done)))} />);

    expect(await screen.findByText('English, German · 12 pages ·', { exact: false })).toBeDefined();
    const time = screen.getByText('2 min. ago');
    expect(time.getAttribute('title')).toBe('Mar 3, 2026, 10:00 AM');
  });

  it.each([
    ['one page, no languages', { languages: [], pages: 1 }, 'Done1 min. ago'],
    ['one page, in English', { languages: ['eng'], pages: 1 }, 'DoneEnglish · 1 min. ago'],
    [
      'no words found',
      { languages: ['eng'], pages: 1, hasText: false },
      'DoneEnglish · 1 min. ago · No words found',
    ],
  ])('writes Done’s line with %s', async (_name, done, line) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-03T10:01:00Z') });

    render(
      <OcrSection
        {...sectionProps(answered(statusAnswer({ ...done, finishedAt: '2026-03-03T10:00:00Z' })))}
      />,
    );

    await screen.findByText('Done');
    expect(lineText()).toBe(line);
  });

  it('shows a Done note as a plain line under it', async () => {
    const note = { code: 'first_pages', numbers: { read: 500, total: 1200, most: 500 } };

    render(<OcrSection {...sectionProps(answered(statusAnswer({ note })))} />);

    expect(
      await screen.findByText('Read the first 500 of 1,200 pages (most is 500).'),
    ).toBeDefined();
  });

  it('combines a long file’s note with why some of its first pages weren’t read', async () => {
    const numbers = { read: 497, lookedAt: 500, total: 1200, most: 500, withText: 1, tooBig: 2 };
    const note = { code: 'first_pages', numbers };

    render(<OcrSection {...sectionProps(answered(statusAnswer({ note })))} />);

    expect(
      await screen.findByText(
        'Read 497 of the first 500 of 1,200 pages (most is 500); 1 already had text; 2 pages too big.',
      ),
    ).toBeDefined();
  });

  it('shows Failed as a red alert with its reason, in place of the pill', async () => {
    render(
      <OcrSection
        {...sectionProps(answered(statusAnswer({ status: 'failed', reason: 'took_too_long' })))}
      />,
    );

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('FailedReading took too long.');
    expect(screen.queryByText('Done')).toBeNull();
  });

  it('names every language by the plain name the Languages setting gives it', async () => {
    const done = { languages: ['chi_sim', 'frk', 'enm', 'srp_latn'], pages: 2 };

    render(<OcrSection {...sectionProps(answered(statusAnswer(done)))} />);

    expect(
      await screen.findByText(
        'Chinese (Simplified), German (Fraktur), English (Middle), Serbian (Latin) · 2 pages ·',
        { exact: false },
      ),
    ).toBeDefined();
  });

  it.each([
    [['pol'], 'FailedPolish isn’t installed on this server.'],
    [['ell', 'pol'], 'FailedGreek and Polish aren’t installed on this server.'],
    [['chi_sim'], 'FailedChinese (Simplified) isn’t installed on this server.'],
  ])('names the ticked languages with no file, %j', async (missingLanguages, line) => {
    const failed = { status: 'failed', reason: 'language_missing', missingLanguages };

    render(<OcrSection {...sectionProps(answered(statusAnswer(failed)))} />);

    expect((await screen.findByRole('alert')).textContent).toBe(line);
  });

  it('reads a reason it doesn’t know as “Something went wrong while reading.”', async () => {
    render(
      <OcrSection
        {...sectionProps(answered(statusAnswer({ status: 'failed', reason: 'cosmic_rays' })))}
      />,
    );

    expect((await screen.findByRole('alert')).textContent).toBe(
      'FailedSomething went wrong while reading.',
    );
  });

  it.each([
    ['not_supported', 'OCR doesn’t read this kind of file.'],
    ['has_text', 'Already has text.'],
    ['auto_ocr_off', 'Auto OCR was off.'],
    ['solar_flare', 'Something went wrong while reading.'],
  ])('shows Skipped %s with its reason under the pill', async (reason, sentence) => {
    render(<OcrSection {...sectionProps(answered(statusAnswer({ status: 'skipped', reason })))} />);

    expect(await screen.findByText('Skipped')).toBeDefined();
    expect(screen.getByText(sentence)).toBeDefined();
  });
});
