// The Tesseract OCR provider: runs the system's `tesseract` on one prepared page and reads its TSV
// answer (one row per page, block, paragraph, line and word, each with its box, words with their
// confidence) into text, words and boxes.
import { findLanguages } from './installed-languages.js';
import type { OcrProvider, ReadWord, Recognized, RecognizeOptions } from './ocr-provider.js';
import { MissingProgram, programPath, runProgram } from './programs.js';
import { TookTooLong, UnreadableImage } from './unreadable-image.js';

/** How the Tesseract provider runs. */
export interface TesseractConfig {
  /** The longest a page may take, in milliseconds: 25 seconds, inside a try's 30. */
  readonly timeLimitMs?: number;
}

/** The TSV row levels Tesseract writes: a page's and a word's. */
const pageLevel = 1;
const wordLevel = 5;

/** One TSV row, by its columns. */
interface Row {
  readonly level: number;
  /** Which block, paragraph and line the row belongs to, as "block.paragraph". */
  readonly paragraph: string;
  readonly line: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly confidence: number;
  readonly text: string;
}

function rowsOf(tsv: string): Row[] {
  return tsv
    .split('\n')
    .slice(1)
    .filter((line) => line !== '')
    .map((line) => {
      const [level, , block, par, lineNumber, , left, top, width, height, conf, ...text] =
        line.split('\t');
      return {
        level: Number(level),
        paragraph: `${String(block)}.${String(par)}`,
        line: `${String(block)}.${String(par)}.${String(lineNumber)}`,
        left: Number(left),
        top: Number(top),
        width: Number(width),
        height: Number(height),
        confidence: Number(conf),
        text: text.join('\t').trim(),
      };
    });
}

/** What Tesseract read on a page, from its TSV answer. */
function recognizedOf(tsv: string): Recognized {
  const rows = rowsOf(tsv);
  const page = rows.find((row) => row.level === pageLevel);
  const pageWidth = page?.width || 1;
  const pageHeight = page?.height || 1;
  const wordRows = rows.filter((row) => row.level === wordLevel && row.text !== '');
  const words: ReadWord[] = wordRows.map((row) => ({
    text: row.text,
    confidence: Math.min(Math.max(row.confidence / 100, 0), 1),
    box: {
      x: row.left / pageWidth,
      y: row.top / pageHeight,
      w: row.width / pageWidth,
      h: row.height / pageHeight,
    },
  }));
  let text = '';
  wordRows.forEach((row, at) => {
    const before = wordRows[at - 1];
    if (before === undefined) text = row.text;
    else if (before.paragraph !== row.paragraph) text += `\n\n${row.text}`;
    else if (before.line !== row.line) text += `\n${row.text}`;
    else text += ` ${row.text}`;
  });
  const confidence =
    words.length === 0 ? 0 : words.reduce((sum, word) => sum + word.confidence, 0) / words.length;
  return { text, confidence, words };
}

/**
 * The Tesseract provider. Its `recognize` reads one prepared PNG page (given only as a picture on
 * standard input: Tesseract takes text there for a list of file names to open, so nothing but a
 * prepared picture may ever reach it) in `languages`, Tesseract codes passed in the order given
 * as one `-l` argument (`eng+deu`; an added language as `extra/pol`), with Tesseract's own language
 * folder named; killed past its time limit or when `signal` fires. A language with no file throws
 * `LanguageMissing` before Tesseract runs, so it never reads quietly without one.
 */
export function createTesseractProvider(config: TesseractConfig = {}): OcrProvider {
  const timeLimitMs = config.timeLimitMs ?? 25_000;
  return {
    id: 'tesseract',
    async recognize(image: Uint8Array, { languages, signal }: RecognizeOptions) {
      const tesseract = await programPath('tesseract');
      const { folder, names } = await findLanguages(languages);
      const timeLimit = AbortSignal.timeout(timeLimitMs);
      const args = ['--tessdata-dir', folder, 'stdin', 'stdout', '-l', names.join('+'), 'tsv'];
      let exit;
      try {
        exit = await runProgram(tesseract, args, image, AbortSignal.any([signal, timeLimit]));
      } catch (error) {
        if (!timeLimit.aborted || signal.aborted) throw error;
        throw new TookTooLong(`Tesseract took longer than ${String(timeLimitMs / 1000)} seconds`, {
          cause: error,
        });
      }
      if (exit.code === 0) return recognizedOf(exit.stdout.toString('utf8'));
      if (exit.code === null) {
        throw new Error(`Tesseract stopped with ${String(exit.signal)} while reading the image`);
      }
      if (/couldn't load any languages|Failed loading language/.test(exit.stderr)) {
        throw new MissingProgram(`Tesseract has no data for ${languages.join(', ')}`);
      }
      if (/cannot be read|pixRead|Unsupported image/i.test(exit.stderr)) {
        throw new UnreadableImage('The file can’t be read as an image: Tesseract couldn’t read it');
      }
      throw new Error(`Tesseract failed reading the image: ${exit.stderr}`);
    },
  };
}
