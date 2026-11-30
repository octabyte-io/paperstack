// Every language's plain name, as OCR shows it anywhere (the OCR panel's Done line, a missing
// language's failure, the "Languages on this server" box): the label the Languages setting's
// option gives it in OCR's manifest, the same name the settings form's picker shows, so "chi_sim"
// reads "Chinese (Simplified)" and "frk" "German (Fraktur)" everywhere. The server reads the
// manifest from its file (see `languages-call.ts`); the panel has it built in (see
// `manifest-language-names.ts`).

/** Each language's plain name, by its Tesseract code. */
export type LanguageNames = ReadonlyMap<string, string>;

/** The Languages setting's options in `manifest` (OCR's manifest), as code → plain name. */
export function languageNamesOf(manifest: unknown): LanguageNames {
  const { settings } = (manifest ?? {}) as {
    settings?: { key: string; options?: { value: string; label: string }[] }[];
  };
  const options = settings?.find(({ key }) => key === 'languages')?.options ?? [];
  return new Map(options.map(({ value, label }) => [value, label]));
}

/** The plain name of language `code` in `names`; the code itself when it isn't an option. */
export const languageName = (names: LanguageNames, code: string): string => names.get(code) ?? code;
