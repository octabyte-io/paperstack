// The installed languages (ADR 0117): a language is installed when its `.traineddata` file is in
// Tesseract's language folder (Built in) or in its `extra` subfolder (Added), a built-in file
// counting first when both have one. Checked before every read, so a ticked language with no file
// fails the document at once, naming it, and Tesseract never quietly reads without it; and listed
// by the `languages` call for the "Languages on this server" box. The folders are looked at each
// time: a file added to `ocr-languages` counts from the next read.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { addedFolder, languageFolder } from './language-folder.js';

/** A ticked language has no file in the language folders: trying again can't help. */
export class LanguageMissing extends Error {
  /** The missing languages' codes, in the order they were ticked. */
  readonly codes: readonly string[];

  constructor(codes: readonly string[]) {
    super(`No file for ${codes.join(', ')} in Tesseract’s language folders`);
    this.name = 'LanguageMissing';
    this.codes = codes;
  }
}

/** Where a language's file is: the image's language folder, or the added ones'. */
export type LanguageKind = 'built_in' | 'added';

/** The language files in the language folders, as their codes, a built-in file first. */
export interface LanguageFiles {
  /** Tesseract's language folder, handed to it as its `--tessdata-dir`. */
  readonly folder: string;
  /** Each language with a file, by its code (the file's name less its ending), and where it is. */
  readonly kinds: ReadonlyMap<string, LanguageKind>;
  /** The codes of the files in the added folder, in name order, Built in or not. */
  readonly added: readonly string[];
}

/** A language file's ending. */
export const fileEnding = '.traineddata';

/** The codes of the language files directly in `folder`, in name order; none when it isn't there. */
async function codesIn(folder: string): Promise<string[]> {
  try {
    const entries = await readdir(folder, { withFileTypes: true });
    return entries
      .filter(
        (entry) => (entry.isFile() || entry.isSymbolicLink()) && entry.name.endsWith(fileEnding),
      )
      .map((entry) => entry.name.slice(0, -fileEnding.length))
      .sort();
  } catch {
    return [];
  }
}

/** The language files in the language folders now. */
export async function languageFiles(): Promise<LanguageFiles> {
  const folder = await languageFolder();
  const kinds = new Map<string, LanguageKind>();
  for (const code of await codesIn(folder)) kinds.set(code, 'built_in');
  const added = await codesIn(join(folder, addedFolder));
  for (const code of added) if (!kinds.has(code)) kinds.set(code, 'added');
  return { folder, kinds, added };
}

/** Where a read's languages are, for Tesseract. */
export interface FoundLanguages {
  /** Tesseract's language folder, handed to it as its `--tessdata-dir`. */
  readonly folder: string;
  /** The languages as Tesseract names them there: `eng` built in, `extra/pol` added. */
  readonly names: readonly string[];
}

/**
 * Finds the languages `codes` (manifest option values, never anything else) in the language
 * folders, a built-in file first; throws {@link LanguageMissing} naming every one with no file.
 */
export async function findLanguages(codes: readonly string[]): Promise<FoundLanguages> {
  const { folder, kinds } = await languageFiles();
  const missing = codes.filter((code) => !kinds.has(code));
  if (missing.length > 0) throw new LanguageMissing(missing);
  const names = codes.map((code) =>
    kinds.get(code) === 'added' ? `${addedFolder}/${code}` : code,
  );
  return { folder, names };
}
