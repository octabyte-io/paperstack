// What words a version has: the one place AI works that out and the only code of AI that reads
// file text or plugin text, for its job and its "Suggest" call. Through the public SDK alone it
// reads the version's file text (read, failed or not read yet; never read at all for a type core
// doesn't read, as pictures) and OCR's plugin text for it (OCR's only: another plugin's text is
// never looked at). Each has real words when it isn't empty or only whitespace. It also builds the
// text sent to the AI provider: the file name, then the file text, a blank line and OCR's plugin
// text (only those with real words, with no labels between them), cut to their first 20,000
// characters at whitespace (with a note when cut).
import { type HandlerContext, refusalOf } from '@octabyte-io/paperstack-plugin-sdk';

/** A version of a document, with its file's name and type as the document answers them. */
export interface WordsVersion {
  readonly documentId: string;
  readonly versionNumber: number;
  readonly fileName: string;
  readonly mimeType: string;
}

/**
 * Where a version's file text stands: read with real words, read with none, failed, not read yet,
 * or never read, as core doesn't read its type.
 */
type FileWords = 'words' | 'noWords' | 'failed' | 'notReadYet' | 'neverRead';

/** Whether OCR handed in plugin text for a version, and whether it has real words. */
type OcrWords = 'words' | 'noWords' | 'none';

/** The text sent to the AI provider, and whether the file text in it was cut. */
export interface SentText {
  readonly text: string;
  readonly cut: boolean;
}

/** A version's words. */
export interface VersionWords {
  readonly fileText: FileWords;
  readonly ocrPluginText: OcrWords;
  readonly sent: SentText;
}

/** Whether a version's file text or OCR's plugin text has real words. */
export const hasRealWords = ({ fileText, ocrPluginText }: VersionWords) =>
  fileText === 'words' || ocrPluginText === 'words';

/** The plugin whose plugin text AI reads. */
export const ocrPluginName = 'ocr';

/** How many characters of the words are sent at most. */
const mostCharacters = 20_000;

/** Whether `text` has real words: anything but whitespace. */
const hasWords = (text: string) => text.trim() !== '';

/**
 * The stored types whose file text core reads: PDF, office files, plain text, email and web pages,
 * as PaperStack's own list of them has it (`apps/api/src/file-texts/text-types.ts`). Any other
 * type, such as a picture, never has file words of its own.
 */
const readTypes: ReadonlySet<string> = new Set([
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation',
  'message/rfc822',
  'text/html',
]);

/** Whether core never reads the file text of a version of type `mimeType`. */
const neverRead = (mimeType: string) => !readTypes.has(mimeType);

/**
 * The first {@link mostCharacters} characters of `text`, cut at the last whitespace or line break
 * before the limit (at the limit itself when there is none), and whether anything was cut.
 */
function firstPart(text: string): SentText {
  const characters = Array.from(text);
  if (characters.length <= mostCharacters) return { text, cut: false };
  const kept = characters.slice(0, mostCharacters + 1).join('');
  const lastSpace = kept.search(/\s\S*$/u);
  return { text: (lastSpace > 0 ? kept.slice(0, lastSpace) : kept).trimEnd(), cut: true };
}

/**
 * The text sent for a file named `fileName` whose words are `texts` (its file text, then OCR's plugin text),
 * and whether it was cut.
 */
function sentFor(fileName: string, texts: readonly string[]): SentText {
  const words = texts
    .map((text) => text.trim())
    .filter(hasWords)
    .join('\n\n');
  const { text, cut } = firstPart(words);
  const note = cut ? ['', '[The text was cut here: the rest of the file isn’t given.]'] : [];
  const lines = [`File name: ${fileName}`, '', 'File text:', text, ...note];
  return { text: lines.join('\n'), cut };
}

/** Where file text `{ state, text }` stands for a file of type `mimeType`. */
function fileWordsOf(mimeType: string, { state, text }: { state: string; text: string }) {
  if (neverRead(mimeType)) return 'neverRead';
  if (state === 'not_read_yet') return 'notReadYet';
  if (state !== 'read') return 'failed';
  return hasWords(text) ? 'words' : 'noWords';
}

/**
 * The words of `version`, or nothing once its document is gone or out of AI's sight (`404`).
 */
export async function wordsOf(
  ctx: HandlerContext,
  version: WordsVersion,
): Promise<VersionWords | undefined> {
  const { documentId, versionNumber, fileName, mimeType } = version;
  let answer;
  try {
    answer = await ctx.api.versions.getText({
      path: { id: documentId, number: String(versionNumber) },
    });
  } catch (error) {
    if (refusalOf(error)?.status === 404) return undefined;
    throw error;
  }
  const ocrs = answer.pluginTexts.find(({ plugin }) => plugin === ocrPluginName);
  return {
    fileText: fileWordsOf(mimeType, answer),
    ocrPluginText: ocrs === undefined ? 'none' : hasWords(ocrs.text) ? 'words' : 'noWords',
    sent: sentFor(fileName, [answer.state === 'read' ? answer.text : '', ocrs?.text ?? '']),
  };
}
