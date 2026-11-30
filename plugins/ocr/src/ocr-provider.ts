// The OCR provider: what reads the words on one page picture. Private to this plugin, never in the
// SDK. Later work (scanned PDFs, other languages, the OCR panel) builds on `recognize`'s shape, so it
// stays as it is: only fields are ever added. Which provider reads is the Provider setting.
import { createTesseractProvider } from './tesseract-provider.js';

/** Where a word sits on the page, as fractions (0 to 1) of the page's width and height. */
interface WordBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** One word read on the page. */
export interface ReadWord {
  readonly text: string;
  /** How sure the provider is of it, from 0 to 1. */
  readonly confidence: number;
  readonly box: WordBox;
}

/** What a provider read on one page. No words is a normal answer: empty text, no words. */
export interface Recognized {
  /** The page's words, a line of the page per line, a blank line between paragraphs. */
  readonly text: string;
  /** How sure the provider is of the page, from 0 to 1 (0 when it found no words). */
  readonly confidence: number;
  readonly words: readonly ReadWord[];
}

/** How to read a page. */
export interface RecognizeOptions {
  /** The languages to read in, as Tesseract's own codes, such as `eng`. */
  readonly languages: readonly string[];
  /** Fires when the read must stop: the try's time limit, or the worker shutting down. */
  readonly signal: AbortSignal;
}

/**
 * Reads the words on page pictures. `recognize` reads one page, a prepared PNG; it throws
 * `UnreadableImage` for a file it can't read and any other error as it is.
 */
export interface OcrProvider {
  readonly id: string;
  recognize(image: Uint8Array, options: RecognizeOptions): Promise<Recognized>;
}

/** The providers OCR knows, by id: the Provider setting's options name the same ids. */
const providers: Readonly<Record<string, () => OcrProvider>> = {
  tesseract: () => createTesseractProvider(),
};

/** The ids of the providers OCR knows. */
export const providerIds: readonly string[] = Object.keys(providers);

/**
 * The provider with id `id`, the Provider setting's value as a read starts. One OCR no longer
 * knows (or none) falls back to Tesseract, with no error, as a saved choice no longer among its
 * options does.
 */
export function pickProvider(id: unknown): OcrProvider {
  const make = typeof id === 'string' && Object.hasOwn(providers, id) ? providers[id] : undefined;
  return (make ?? createTesseractProvider)();
}
