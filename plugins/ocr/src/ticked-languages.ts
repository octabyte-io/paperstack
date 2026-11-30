// The Languages setting as a run reads it: the one place OCR reads `ctx.settings.languages`.
import type { HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';

/**
 * The languages ticked in the settings `ctx` holds, as Tesseract codes in the setting's options'
 * order (PaperStack hands only its options, in that order), or `whenNone` when none is: each
 * caller says what nothing ticked means to it.
 */
export function tickedLanguages(ctx: HandlerContext, whenNone: readonly string[]): string[] {
  const { languages } = ctx.settings;
  return Array.isArray(languages) && languages.length > 0 ? [...languages] : [...whenNone];
}
