import { HttpStatus } from '@nestjs/common';
import type { Readable } from 'node:stream';
import { detectCfbf } from '@file-type/cfbf';
import { type FileTypeResult, FileTypeParser } from 'file-type';
import { ProblemException } from '../api-pattern/problem.js';
import { validationFailed } from '../api-pattern/validation.js';
import { oldOfficeExtensionOf } from './compound-file.js';
import { firstBytes } from './first-bytes.js';
import { type AllowedTypes, type KnownType, knownTypeOf } from './known-types.js';

/** How much of a file is read to tell its type (ADR 0014). */
const sampleSize = 64 * 1024;
/**
 * How far into a Compound File container the api reads to find its directory, which names what it
 * holds and can lie anywhere in the file (ADR 0014).
 */
const compoundFileReach = 16 * 1024 * 1024;

/**
 * A parser for one file: a `FileTypeParser` keeps the file it is reading on itself, so two uploads
 * typed at the same moment through one parser could each be given the other's type.
 */
const newParser = () => new FileTypeParser({ customDetectors: [detectCfbf] });

/** The file name's last extension, lowercase, without the dot; none for `scan`, `.env` or `scan.`. */
function extensionOf(fileName: string): string | undefined {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 && dot < fileName.length - 1 ? fileName.slice(dot + 1).toLowerCase() : undefined;
}

/** Whether the sample reads as text: valid UTF-8 (a character cut at its end is fine) and no zero bytes. */
function looksLikeText(sample: Buffer, whole: boolean): boolean {
  if (sample.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample, { stream: !whole });
    return true;
  } catch {
    return false;
  }
}

/** A type the api decided on: one it knows, or only the MIME type `file-type` reported. */
interface Decided {
  mimeType: string;
  known?: KnownType;
}

/** The file's type from its first bytes, its name only breaking ties (ADR 0014); `undefined` when unknown. */
function typeOf(
  sample: Buffer,
  whole: boolean,
  signature: FileTypeResult | undefined,
  fileName: string,
  allowed: AllowedTypes,
): Decided | undefined {
  const byName = knownTypeOf(extensionOf(fileName));
  // XML is text, so a text type such as SVG that opens with an XML declaration is judged as text.
  const xmlText = signature?.ext === 'xml' && byName?.rule === 'text';
  if (signature && !xmlText) {
    // A plain Compound File is an old Office type only when its directory shows that type's part.
    const detected =
      signature.ext === 'cfb' ? (oldOfficeExtensionOf(sample) ?? signature.ext) : signature.ext;
    const known =
      signature.ext === 'zip' && byName?.rule === 'zip' ? byName : knownTypeOf(detected);
    return known && known.rule !== 'text'
      ? { known, mimeType: known.mimeType }
      : { mimeType: signature.mime };
  }
  if (byName?.rule === 'text' && allowed.allows(byName) && looksLikeText(sample, whole)) {
    return { known: byName, mimeType: byName.mimeType };
  }
  return undefined;
}

const notAllowed = (detectedType: string | null) =>
  new ProblemException(
    HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    'file_type_not_allowed',
    "This type of file can't be uploaded here.",
    { members: { detectedType } },
  );

/**
 * Types an uploaded file by its first bytes before anything is stored (ADR 0014), and answers its
 * MIME type with the file's stream from byte 0. Refuses an empty file with `400` on `file`, and a
 * type that isn't allowed (or isn't known) with `415 file_type_not_allowed`. While any file is
 * allowed, a file of no known type is `application/octet-stream`.
 */
export async function checkFileType(
  stream: Readable,
  fileName: string,
  allowed: AllowedTypes,
): Promise<{ mimeType: string; stream: Readable }> {
  let start = await firstBytes(stream, sampleSize);
  if (start.whole && start.sample.length === 0) {
    throw validationFailed([{ field: 'file', message: 'Must not be empty.' }]);
  }
  const parser = newParser();
  let signature = await parser.fromBuffer(start.sample);
  if (signature?.ext === 'cfb' && !start.whole) {
    start = await firstBytes(start.stream, compoundFileReach);
    signature = await parser.fromBuffer(start.sample);
  }
  const type = typeOf(start.sample, start.whole, signature, fileName, allowed);
  if (allowed.anyFile) {
    return { mimeType: type?.mimeType ?? 'application/octet-stream', stream: start.stream };
  }
  if (!type?.known || !allowed.allows(type.known)) throw notAllowed(type?.mimeType ?? null);
  return { mimeType: type.mimeType, stream: start.stream };
}
