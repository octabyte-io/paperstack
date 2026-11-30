// OCR's `languages` call, the "Languages on this server" box's answer, on the SDK's test environment:
// the installed languages (Built in, or Added in the `extra` folder, which is the `ocr-languages`
// folder in the worker), the file names there that aren't a known language, and the saved ticked
// languages with no file. Each test reads from a language folder of its own, the real built-in
// files linked in, so the real folder is never written to.
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeLanguageFolder, type TestLanguageFolder } from '../testing/language-folder.js';
import { slow, startOcr } from '../testing/ocr.js';
import { expectTesseract } from '../testing/tesseract.js';
import { languageFolder } from './language-folder.js';

const testFolder = vi.hoisted(() => ({ path: undefined as string | undefined }));

vi.mock(import('./language-folder.js'), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    languageFolder: () => Promise.resolve(testFolder.path ?? real.languageFolder()),
  };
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

/** What the `languages` call answers an admin, from the settings page, with `settings` saved. */
async function languagesAnswer(settings?: { languages: string[] }) {
  await using ps = await startOcr(settings === undefined ? {} : { settings });
  return await ps.plugin.call('languages', { where: 'settings', as: ps.person });
}

describe('OCR’s languages call', slow, () => {
  it('lists the built-in languages, by plain name, and nothing missing with English ticked', async () => {
    const answer = await languagesAnswer();

    // The test computer's own Tesseract has these at least (the image has Spanish and Italian too).
    expect(answer).toMatchObject({ unknownFiles: [], missing: [] });
    expect((answer as { installed: unknown[] }).installed).toEqual(
      expect.arrayContaining([
        { code: 'eng', name: 'English', kind: 'built_in' },
        { code: 'deu', name: 'German', kind: 'built_in' },
        { code: 'fra', name: 'French', kind: 'built_in' },
      ]),
    );
  });

  it('never lists Tesseract’s own files that aren’t a language, such as osd', async () => {
    const { installed } = (await languagesAnswer()) as { installed: { code: string }[] };

    expect(installed.map(({ code }) => code)).not.toContain('osd');
  });

  it('lists a language added to the extra folder as Added, in name order', async () => {
    await languages.add('pol', 'deu');
    await languages.add('ces', 'deu');

    const { installed } = (await languagesAnswer()) as {
      installed: { code: string; name: string; kind: string }[];
    };

    const added = installed.filter(({ kind }) => kind === 'added');
    expect(added).toEqual([
      { code: 'ces', name: 'Czech', kind: 'added' },
      { code: 'pol', name: 'Polish', kind: 'added' },
    ]);
    const names = installed.map(({ name }) => name);
    expect(names).toEqual(names.toSorted((a, b) => a.localeCompare(b, 'en')));
  });

  it('notes each file in the extra folder that isn’t a known language, and nothing else there', async () => {
    await writeFile(join(languages.path, 'extra', 'pol_custom.traineddata'), 'made up');
    await writeFile(join(languages.path, 'extra', 'README.txt'), 'notes');

    const answer = await languagesAnswer();

    expect(answer).toMatchObject({ unknownFiles: ['pol_custom.traineddata'] });
    expect(JSON.stringify(answer)).not.toContain('README');
  });

  it('reports the saved ticked languages with no file, in option order', async () => {
    await languages.add('pol', 'deu');

    const answer = await languagesAnswer({ languages: ['ell', 'pol', 'ces'] });

    expect(answer).toMatchObject({
      missing: [
        { code: 'ces', name: 'Czech' },
        { code: 'ell', name: 'Greek' },
      ],
    });
  });

  it('answers no paths, sizes or file contents', async () => {
    await languages.add('pol', 'deu');
    await writeFile(join(languages.path, 'extra', 'odd.traineddata'), 'secret words');

    const answer = JSON.stringify(await languagesAnswer({ languages: ['ell'] }));

    expect(answer).not.toContain('/');
    expect(answer).not.toContain(languages.path);
    expect(answer).not.toContain('secret words');
    expect(answer).not.toMatch(/size|bytes|path|fast|best/iu);
  });

  it('answers an empty Added list when the extra folder is missing', async () => {
    await rm(join(languages.path, 'extra'), { recursive: true });

    const { installed, unknownFiles } = (await languagesAnswer()) as {
      installed: { kind: string }[];
      unknownFiles: string[];
    };

    expect(installed.some(({ kind }) => kind === 'added')).toBe(false);
    expect(unknownFiles).toEqual([]);
  });
});
