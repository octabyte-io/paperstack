// The plain language names of OCR's manifest, built into the OCR panel's browser code (the UI build
// bundles the manifest's JSON), so the panel names languages as the settings form does. Left out of
// the server build, which can't import a file outside `src`: the server reads the manifest from its
// file instead (see `languages-call.ts`).
import manifest from '../manifest.json' with { type: 'json' };
import { languageNamesOf } from './language-names.js';

/** Each language's plain name, by its Tesseract code, as OCR's manifest names it. */
export const languageNames = languageNamesOf(manifest);
