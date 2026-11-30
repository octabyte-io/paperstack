// OCR's installed languages, on the SDK's test environment with the real `tesseract`: a language
// whose file was added to the `extra` folder (the `ocr-languages` folder, in the worker) is read as
// `extra/<code>`, and a ticked language with no file fails the document at once, naming it. Each
// test reads from a language folder of its own, the real built-in files linked in, so the real
// folder is never written to.
import type { PluginJobCode } from '@octabyte-io/paperstack-plugin-sdk';
import { germanLetterJpg } from '@paperstack/config/test-files';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeLanguageFolder, type TestLanguageFolder } from '../testing/language-folder.js';
import { found, runOcr, slow, startOcr, statusOf, upload } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';
import { languageFolder } from './language-folder.js';
import { runProgram } from './programs.js';

const testFolder = vi.hoisted(() => ({ path: undefined as string | undefined }));

vi.mock(import('./language-folder.js'), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    languageFolder: () => Promise.resolve(testFolder.path ?? real.languageFolder()),
  };
});

vi.mock(import('./programs.js'), async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, runProgram: vi.fn(real.runProgram) };
});

await expectTesseract();
const realFolder = await languageFolder();

/** The test's own language folder, which OCR reads from. */
let languages: TestLanguageFolder;

beforeEach(async () => {
  languages = await makeLanguageFolder(realFolder);
  testFolder.path = languages.path;
});

afterEach(async () => {
  testFolder.path = undefined;
  await languages[Symbol.asyncDispose]();
});

/** The `-l` argument of each time `tesseract` ran since the test started, oldest first. */
const tesseractLanguages = () =>
  vi
    .mocked(runProgram)
    .mock.calls.filter(([path]) => path.endsWith('/tesseract'))
    .map(([, args]) => args[args.indexOf('-l') + 1]);

/** "Read text" steps that count how often their listing step ran into `listed`. */
const countingListings =
  (listed: { count: number }) =>
  (steps: PluginJobCode): PluginJobCode => ({
    ...steps,
    async items(input, ctx) {
      listed.count += 1;
      return (await steps.items?.(input, ctx)) ?? [];
    },
  });

describe('OCR’s installed languages', slow, () => {
  it('reads a language added to the extra folder as extra/<code>, in option order', async () => {
    vi.mocked(runProgram).mockClear();
    // The German file under Polish's name: it proves the folder wiring, not Polish reading.
    await languages.add('pol', 'deu');
    await using ps = await startOcr({ settings: { languages: ['pol', 'eng'] } });
    const id = await upload(ps, await germanLetterJpg(), 'brief.jpg', 'image/jpeg');

    await ps.settle();

    expect(tesseractLanguages()).toEqual(['eng+extra/pol']);
    expect(await found(ps, 'Größe')).toEqual([id]);
    expect(await statusOf(ps, id)).toMatchObject({ status: 'done', languages: ['eng', 'pol'] });
  });

  it('fails a document at once, no retry, when a ticked language has no file', async () => {
    vi.mocked(runProgram).mockClear();
    const listed = { count: 0 };
    await using ps = await startOcr({
      settings: { languages: ['pol'] },
      readText: countingListings(listed),
    });
    const id = await upload(ps, await germanLetterJpg(), 'brief.jpg', 'image/jpeg');

    await ps.settle();

    expect(await statusOf(ps, id)).toMatchObject({
      status: 'failed',
      reason: 'language_missing',
      missingLanguages: ['pol'],
      languages: ['pol'],
    });
    expect(listed.count).toBe(1);
    expect(tesseractLanguages()).toEqual([]);
    expect(ps.jobRuns()).toMatchObject([{ job: 'read-text', status: 'failed' }]);
  });

  it('names every ticked language that has no file, in option order', async () => {
    await using ps = await startOcr({ settings: { languages: ['pol', 'eng', 'ell'] } });
    const id = await upload(ps, await germanLetterJpg(), 'brief.jpg', 'image/jpeg');

    await ps.settle();

    expect(await statusOf(ps, id)).toMatchObject({
      status: 'failed',
      reason: 'language_missing',
      missingLanguages: ['ell', 'pol'],
    });
  });

  it('reads the document on "Run OCR again" once the language’s file is added', async () => {
    await using ps = await startOcr({ settings: { languages: ['pol'] } });
    const id = await upload(ps, await germanLetterJpg(), 'brief.jpg', 'image/jpeg');
    await ps.settle();
    expect(await statusOf(ps, id)).toMatchObject({ status: 'failed' });

    await languages.add('pol', 'deu');
    await runOcr(ps, id);
    await ps.settle();

    expect(await statusOf(ps, id)).toMatchObject({
      status: 'done',
      reason: null,
      missingLanguages: [],
      languages: ['pol'],
    });
    expect(await found(ps, 'Größe')).toEqual([id]);
  });
});
