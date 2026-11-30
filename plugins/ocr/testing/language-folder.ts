// A Tesseract language folder of a test's own: the real one's files linked in, and an
// `extra` folder (as the `ocr-languages` folder is mounted in the worker) the test adds files to.
// The real folders are never written to.
import { copyFile, mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A test's own language folder, removed when disposed. */
export interface TestLanguageFolder extends AsyncDisposable {
  /** Where it is. */
  readonly path: string;
  /** Adds language `code` to its `extra` folder: a copy of built-in language `from`'s file. */
  add(code: string, from: string): Promise<void>;
}

/**
 * A new language folder holding what the real one, `real` (the folder OCR reads from), holds: its
 * built-in languages and configs, and an empty `extra` folder.
 */
export async function makeLanguageFolder(real: string): Promise<TestLanguageFolder> {
  const path = await mkdtemp(join(tmpdir(), 'ocr-languages-'));
  await mkdir(join(path, 'extra'));
  // Tesseract's `configs` folder too, which names its `tsv` answer.
  for (const name of await readdir(real)) {
    if (name !== 'extra') await symlink(join(real, name), join(path, name));
  }
  return {
    path,
    add: (code, from) =>
      copyFile(join(real, `${from}.traineddata`), join(path, 'extra', `${code}.traineddata`)),
    [Symbol.asyncDispose]: () => rm(path, { recursive: true, force: true }),
  };
}
