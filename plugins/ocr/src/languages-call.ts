// OCR's `languages` call: the answer the "Languages on this server" box on OCR's settings page
// draws, read afresh each time the box opens (ADR 0109). It takes no input: it looks only in
// Tesseract's fixed language folder and its `extra` subfolder (the `ocr-languages` folder, in the
// worker) and answers file names turned into languages, never a path, size, file set or contents.
// A language is known when it is one of the Languages setting's options, the only values a read
// can ever get, and is named by that option's plain name. Nothing is stored.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';

import { fileEnding, type LanguageKind, languageFiles } from './installed-languages.js';
import { languageName, type LanguageNames, languageNamesOf } from './language-names.js';
import { tickedLanguages } from './ticked-languages.js';

/** The most unknown file names answered, so the answer stays far below the 64 KB a call may give. */
const mostUnknownFiles = 50;

/** The Languages setting's plain names, read once from OCR's own manifest. */
let knownLanguages: Promise<LanguageNames> | undefined;

async function readKnownLanguages(): Promise<LanguageNames> {
  // `manifest.json` sits beside `src` (tests) and `dist` (PaperStack) alike.
  const text = await readFile(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'manifest.json'),
    'utf8',
  );
  return languageNamesOf(JSON.parse(text));
}

/**
 * An installed language, as the box shows it: Built in (the image's) or Added (`ocr-languages`).
 * This and {@link Languages} are types, not interfaces, so they count as the plain JSON a call
 * answers.
 */
export type InstalledLanguage = {
  code: string;
  name: string;
  kind: LanguageKind;
};

/** What the `languages` call answers. */
export type Languages = {
  /** The installed languages that are options, by plain name A to Z. */
  installed: InstalledLanguage[];
  /** The added files whose name is no option, in name order. */
  unknownFiles: string[];
  /** The saved ticked languages with no file, in option order. */
  missing: { code: string; name: string }[];
};

/** The `languages` call's answer for the saved settings in `ctx`. */
export async function languagesOnServer(ctx: HandlerContext): Promise<Languages> {
  knownLanguages ??= readKnownLanguages();
  const known = await knownLanguages;
  const { kinds, added } = await languageFiles();
  const installed = [...kinds]
    .filter(([code]) => known.has(code))
    .map(([code, kind]): InstalledLanguage => ({ code, name: languageName(known, code), kind }));
  const unknownFiles = added
    .filter((code) => !known.has(code))
    .map((code) => `${code}${fileEnding}`);
  // Nothing ticked means nothing is missing: the box warns only of saved ticks.
  const missing = tickedLanguages(ctx, [])
    .filter((code) => !kinds.has(code) || !known.has(code))
    .map((code) => ({ code, name: languageName(known, code) }));
  return {
    installed: installed.sort((a, b) => a.name.localeCompare(b.name, 'en')),
    unknownFiles: unknownFiles.slice(0, mostUnknownFiles),
    missing,
  };
}
