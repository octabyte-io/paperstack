// OCR's Provider and Languages settings, on the SDK's test environment with the real `tesseract`:
// each read takes the provider and languages saved as it starts. The programs run as ever; the
// test only watches what they were run with.
import { readFileSync } from 'node:fs';

import { createTestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { germanLetterJpg, receiptPicture } from '@paperstack/config/test-files';
import { describe, expect, it, vi } from 'vitest';

import { found, slow, startOcr, statusOf, upload } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';
import ocr from './index.js';
import { runProgram } from './programs.js';

vi.mock(import('./programs.js'), async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, runProgram: vi.fn(real.runProgram) };
});

await expectTesseract();

/** The `-l` argument of each time `tesseract` ran, oldest first. */
const tesseractLanguages = () =>
  vi
    .mocked(runProgram)
    .mock.calls.filter(([path]) => path.endsWith('/tesseract'))
    .map(([, args]) => args[args.indexOf('-l') + 1]);

describe('OCR’s settings', slow, () => {
  it('turns on with nothing saved, reading in English with Tesseract', async () => {
    vi.mocked(runProgram).mockClear();
    await using ps = await startOcr();
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');

    await ps.settle();

    expect(ps.plugin.state).toBe('on');
    expect(await found(ps, 'Starbucks')).toEqual([id]);
    expect(tesseractLanguages()).toEqual(['eng']);
  });

  it('hands Tesseract the ticked languages in option order, whatever order they were saved', async () => {
    vi.mocked(runProgram).mockClear();
    await using ps = await startOcr();
    await ps.plugin.saveSettings({ languages: ['deu', 'eng'] });
    await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');

    await ps.settle();

    expect(tesseractLanguages()).toEqual(['eng+deu']);
  });

  it('reads the next image in a changed setting, with no restart', async () => {
    vi.mocked(runProgram).mockClear();
    await using ps = await startOcr();
    await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();
    await ps.plugin.saveSettings({ languages: ['fra', 'eng'] });
    await upload(ps, await receiptPicture('jpg'), 'receipt.jpg', 'image/jpeg');

    await ps.settle();

    expect(tesseractLanguages()).toEqual(['eng', 'eng+fra']);
  });

  it('finds the German letter by "Größe" with German ticked, and says it read it in both', async () => {
    await using ps = await startOcr({ settings: { languages: ['deu', 'eng'] } });
    const id = await upload(ps, await germanLetterJpg(), 'brief.jpg', 'image/jpeg');

    await ps.settle();

    expect(await found(ps, 'Größe')).toEqual([id]);
    expect(await statusOf(ps, id)).toMatchObject({ status: 'done', languages: ['eng', 'deu'] });
  });

  it('refuses saving a language that isn’t an option, so it never reaches Tesseract', async () => {
    vi.mocked(runProgram).mockClear();
    await using ps = await startOcr();

    await expect(
      ps.plugin.saveSettings({ languages: ['eng --tessdata-dir /etc'] }),
    ).rejects.toThrow(/Languages can’t hold "eng --tessdata-dir \/etc"/);
    await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');
    await ps.settle();

    expect(tesseractLanguages()).toEqual(['eng']);
  });

  it('reads with Tesseract when the saved provider is one OCR no longer has', async () => {
    vi.mocked(runProgram).mockClear();
    const manifest = JSON.parse(
      readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'),
    ) as { settings: { key: string; options: object[] }[] };
    const settings = manifest.settings.map((setting) =>
      setting.key === 'provider'
        ? { ...setting, options: [...setting.options, { value: 'gone', label: 'Gone' }] }
        : setting,
    );
    await using ps = await createTestEnvironment({
      plugin: ocr,
      manifest: { ...manifest, settings },
      settings: { provider: 'gone' },
    });
    const id = await upload(ps, await receiptPicture('png'), 'receipt.png', 'image/png');

    await ps.settle();

    expect(await found(ps, 'Starbucks')).toEqual([id]);
    expect(tesseractLanguages()).toEqual(['eng']);
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', failedItems: [] }]);
  });
});
