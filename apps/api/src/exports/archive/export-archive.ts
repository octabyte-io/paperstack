import type { Readable } from 'node:stream';
import type { DetailedPicture } from '../export-details.js';
import {
  type LaidOutDocuments,
  type LaidOutEntry,
  type LaidOutFile,
  layOutArchive,
} from './archive-layout.js';
import { checkedFile, type StoredFiles } from './checked-file.js';
import { documentsCsv } from './documents-csv.js';
import { exportJson, type WrittenVersion } from './export-json.js';
import { leftOutCsv, type LeftOutRow } from './left-out-csv.js';
import { readMe } from './read-me.js';
import { writeZip, type ZipEntry } from './zip-writer.js';

// The export archive module (ADR 0131): given the frozen picture, it works out every path in the
// ZIP and streams the ZIP. Nothing outside this folder knows how the ZIP is laid out or written.

/** What building an archive needs from outside: the stored files, and where to report progress. */
export interface ArchiveSources extends StoredFiles {
  /**
   * The words of a version's file text (`plugin` null) or of a plugin's text as they are now, or
   * `undefined` when they are gone or none are left.
   */
  readText: (versionId: string, plugin: string | null) => Promise<string | undefined>;
  /**
   * Called each time one more document's files are all written. The next document waits for it,
   * and its failing fails the ZIP's stream: the way to stop an export between documents.
   */
  onDocumentDone?: () => Promise<void>;
}

/** What went in, counted as the ZIP is written. */
interface ArchiveCounts {
  /** Documents with at least one file in `files/`. */
  documents: number;
  /** Rows of `left out.csv`. */
  leftOut: number;
}

/** A ZIP being built: its file name (`<top folder>.zip`), its bytes, and once they end, its counts. */
export interface ExportArchive {
  fileName: string;
  stream: Readable;
  /** Final once `stream` has ended. */
  counts: ArchiveCounts;
}

/**
 * How `left out.csv` names a file found gone or damaged while the ZIP is written: a document
 * deleted for good by its title, a missing or damaged older version as `<Title> (version N)`.
 */
function vanishedRow({ leftOutAs }: LaidOutFile, reason: LeftOutRow['reason']): LeftOutRow {
  const { title, folder, olderVersion } = leftOutAs;
  const whole = olderVersion === null || reason === 'deleted_while_running';
  return {
    title: whole ? title : `${title} (version ${String(olderVersion)})`,
    folder,
    reason,
  };
}

/**
 * `documents.csv`, once every file is written: a row for each document with a file in the ZIP,
 * pointing at its newest file written (its current one unless that one vanished), by `written`.
 */
function documentsEntry(entry: LaidOutDocuments, written: ReadonlyMap<string, string>): ZipEntry {
  const rows = entry.rows.flatMap((row) => {
    const path = written.get(row.documentId);
    return path === undefined ? [] : [{ ...row, path: path.slice(entry.top.length) }];
  });
  return { path: entry.path, data: Buffer.from(documentsCsv(entry.fields, rows), 'utf8') };
}

/**
 * The text files of `file`'s version, once its file is written, each read when its turn comes;
 * the path of each one written is added to `written`.
 */
async function* textEntries(
  file: LaidOutFile,
  sources: ArchiveSources,
  written: string[],
): AsyncGenerator<ZipEntry> {
  for (const text of file.texts) {
    const words = await sources.readText(file.versionId, text.plugin);
    if (words !== undefined) {
      yield { path: text.path, data: Buffer.from(words, 'utf8') };
      written.push(text.path);
    }
  }
}

/**
 * The ZIP's entries in order, each stored file checked and written only when its turn comes. A
 * file found gone or damaged is left out instead, named in `left out.csv`, which comes last; a
 * document deleted for good is named once.
 */
async function* zipEntries(
  entries: readonly LaidOutEntry[],
  sources: ArchiveSources,
  counts: ArchiveCounts,
): AsyncGenerator<ZipEntry> {
  const vanished: LeftOutRow[] = [];
  const deleted = new Set<string>();
  /** The path of each document's newest file written, by document id. */
  const written = new Map<string, string>();
  /** Each version's file written and its text files written, by version id. */
  const writtenVersions = new Map<string, WrittenVersion>();
  let wroteOfDocument = false;
  for (const entry of entries) {
    if (entry.kind === 'folder') {
      yield { path: entry.path, directory: true };
    } else if (entry.kind === 'documents') {
      yield documentsEntry(entry, written);
    } else if (entry.kind === 'json') {
      const json = exportJson(entry, writtenVersions, vanished);
      yield { path: entry.path, data: Buffer.from(json, 'utf8') };
    } else if (entry.kind === 'leftOut') {
      const rows = [...entry.rows, ...vanished];
      counts.leftOut = rows.length;
      yield { path: entry.path, data: Buffer.from(leftOutCsv(rows), 'utf8') };
    } else if (entry.kind === 'readMe') {
      const files = [...writtenVersions.values()];
      const text = readMe(
        entry,
        {
          documents: counts.documents,
          files: files.length,
          texts: files.reduce((sum, { texts }) => sum + texts.length, 0),
        },
        vanished,
      );
      yield { path: entry.path, data: Buffer.from(text, 'utf8') };
    } else {
      // A document found deleted for good at an earlier version is named once already.
      if (!deleted.has(entry.documentId)) {
        const data = await checkedFile(entry, sources);
        if (typeof data !== 'string') {
          // The writer asks for the next entry only once this file is fully written.
          yield Buffer.isBuffer(data) ? { path: entry.path, data } : { path: entry.path, ...data };
          const texts: string[] = [];
          yield* textEntries(entry, sources, texts);
          writtenVersions.set(entry.versionId, { path: entry.path, texts });
          wroteOfDocument = true;
          if (!written.has(entry.documentId)) written.set(entry.documentId, entry.path);
        } else {
          if (data === 'deleted_while_running') deleted.add(entry.documentId);
          vanished.push(vanishedRow(entry, data));
        }
      }
      if (entry.lastOfDocument) {
        if (wroteOfDocument) counts.documents += 1;
        wroteOfDocument = false;
        await sources.onDocumentDone?.();
      }
    }
  }
}

/**
 * Builds the ZIP of `picture` (named `PaperStack export - <what> - <YYYY-MM-DD>.zip`): every
 * path is worked out before the stream starts, then the stored files are read one by one as the
 * stream is read, and the metadata files last, `READ ME.txt` with them.
 */
export function exportArchive(picture: DetailedPicture, sources: ArchiveSources): ExportArchive {
  const layout = layOutArchive(picture);
  const counts: ArchiveCounts = { documents: 0, leftOut: 0 };
  return {
    fileName: `${layout.name}.zip`,
    stream: writeZip(zipEntries(layout.entries, sources, counts), picture.asOf),
    counts,
  };
}
