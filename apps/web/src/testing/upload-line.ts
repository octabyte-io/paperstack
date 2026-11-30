import type { Document } from '../document-list';
import { type DuplicateMatch, type FileFacts, type UploadOutcome } from '../upload-answer';
import {
  emptyLine,
  type LineChange,
  type LineEvent,
  nextLine,
  type UploadLine,
} from '../upload-line';

// Files, limits and lines shared by the upload line's rule tests.

export const MB = 1024 * 1024;
export const limit = 100 * MB;
const pdf = { mimeType: 'application/pdf', extensions: ['pdf'] };
const jpg = { mimeType: 'image/jpeg', extensions: ['jpg', 'jpeg'] };
const png = { mimeType: 'image/png', extensions: ['png'] };
export const limits = { maxSizeBytes: limit, allowedTypes: [pdf, jpg, png] };
export const contract = { name: 'Contract Northwind v2.pdf', size: Math.round(1.6 * MB) };
export const survey = { name: 'Site survey scans.pdf', size: 214 * MB };

const jane = { id: 'u1', name: 'Jane Müller', deactivated: false };

export const saved: Document = {
  id: 'd1',
  title: 'Contract Northwind v2',
  fileName: contract.name,
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: contract.size,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'delete',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-10-11T10:00:00.000Z',
  createdBy: jane,
  updatedAt: '2026-10-11T10:00:00.000Z',
  updatedBy: jane,
  tags: [],
  folder: null,
  values: [],
};

/** The flood limit's refusal of an upload, with its `Retry-After` header. */
export const tooMany = (retryAfter: string | null): UploadOutcome => ({
  kind: 'answered',
  status: 429,
  body: {
    type: 'about:blank',
    title: 'Too Many Requests',
    status: 429,
    code: 'rate_limited',
    detail: 'Too many requests. Wait a moment and try again.',
  },
  ...(retryAfter !== null && { retryAfter }),
});

/** `count` small PDFs named "1.pdf", "2.pdf", ... */
export const pdfs = (count: number, from = 1) =>
  Array.from({ length: count }, (_, at) => ({ name: `${String(from + at)}.pdf`, size: MB }));

export const states = (line: UploadLine) =>
  line.files.map(({ file, state }) => `${file.name} ${state}`);
export const names = (files: readonly { file: FileFacts }[]) => files.map(({ file }) => file.name);

/** A fingerprint of its own for file `id`: 64 small hex letters. */
export const fingerprintOf = (id: string) => id.padStart(64, '0');

/** A document already kept, which the files a test makes Duplicates match. */
export const kept: DuplicateMatch = {
  documentId: '0199a1b2-0000-7000-8000-000000000001',
  title: 'Office lease',
  versionNumber: 1,
  isCurrentVersion: true,
  inTrash: false,
};

/**
 * `nextLine`, where every file the line checks gets its fingerprint and the api's answer at once:
 * the files with an id among `duplicates` are Duplicates of `kept`, the others aren't, so the
 * files the line lets through start sending.
 */
function nextChecked<F extends FileFacts>(
  line: UploadLine<F>,
  event: LineEvent<F>,
  duplicates: readonly string[] = [],
): LineChange<F> {
  const change = nextLine(line, event);
  let next = change.line;
  const start = [...change.start];
  const queue = [...(change.fingerprint ?? [])];
  for (let file = queue.shift(); file; file = queue.shift()) {
    const { id } = file;
    next = nextLine(next, { type: 'fingerprinted', id, sha256: fingerprintOf(id) }).line;
    const duplicateOf = duplicates.includes(id) ? [kept] : [];
    const checked = nextLine(next, { type: 'checked', id, duplicateOf });
    next = checked.line;
    start.push(...checked.start);
    queue.push(...(checked.fingerprint ?? []));
  }
  return { ...change, line: next, start, fingerprint: undefined };
}

/** `nextLine`, where every file the line checks turns out not to be a Duplicate. */
export const nextUnique = <F extends FileFacts>(line: UploadLine<F>, event: LineEvent<F>) =>
  nextChecked(line, event);

/** The ids of the files to make in a test line, by what happened to them. */
interface LineStory {
  /** Saved, in the order they finish (each one sending by then). */
  done?: string[];
  /** Failed with a dropped connection, after the saved ones. */
  failed?: string[];
  /** Duplicates of `kept`, found by the check. */
  duplicates?: string[];
  /** Duplicates skipped, before any file finishes. */
  skipped?: string[];
  /** Duplicates uploaded anyway, before any file finishes. */
  anyway?: string[];
}

/** A line of `pdfs(count)`, where the files with the given ids went as `story` tells. */
export function lineWith(
  count: number,
  { done = [], failed = [], duplicates = [], skipped = [], anyway = [] }: LineStory = {},
) {
  const step = (event: LineEvent) => nextChecked(line, event, duplicates).line;
  let line: UploadLine = emptyLine;
  line = step({ type: 'picked', files: pdfs(count), limits });
  for (const id of skipped) line = step({ type: 'skipped', id });
  for (const id of anyway) line = step({ type: 'uploadedAnyway', id });
  const finish = (id: string, outcome: UploadOutcome) => {
    line = step({ type: 'progress', id, sent: 0.5 });
    line = step({ type: 'finished', id, outcome });
  };
  for (const id of done) finish(id, { kind: 'answered', status: 201, body: saved });
  for (const id of failed) finish(id, { kind: 'connection-dropped' });
  return line;
}
