import type { DetailedPicture, DetailField } from '../export-details.js';
import { nameArchive, textNameEnd } from './archive-names.js';
import type { DocumentRow } from './documents-csv.js';
import type { LaidOutJson } from './export-json.js';
import type { LeftOutRow } from './left-out-csv.js';
import type { LaidOutReadMe } from './read-me.js';

// Where everything goes in the ZIP (ADR 0131), worked out from the frozen picture before the first
// byte is written: one top folder, `files/` copying the folders the picture holds (a folder export
// starts with that folder, a whole-organization export at the top, a selection with only the
// folders its documents need), each file named by its document's title, older versions beside it,
// `text/` copying the same folders with each version's words beside where its file sits, and the
// metadata files last. Every name comes from the name rule (archive-names.ts).

/** One stored version's file, as the layout places it in the ZIP. */
export interface LaidOutFile {
  kind: 'file';
  path: string;
  storageKey: string;
  versionId: string;
  /** The SHA-256 the file was stored with, which its bytes must still match. */
  sha256: string;
  documentId: string;
  /**
   * How `left out.csv` names it if its file vanishes: its document's title and folder, and its
   * number when it is an older version.
   */
  leftOutAs: { title: string; folder: string; olderVersion: number | null };
  /** Whether it is the document's last file in the ZIP, so the document is done once it is written. */
  lastOfDocument: boolean;
  /**
   * Its version's texts, each written under `text/` right after the file (and only when the file
   * is): the file text (`plugin` null) or a plugin's text.
   */
  texts: { path: string; plugin: string | null }[];
}

/**
 * `documents.csv`: a row for each document of the picture, of which only those with a file written
 * are kept, and the organization's fields. `top` is the top folder's path, which the rows' paths
 * are written inside of.
 */
export interface LaidOutDocuments {
  kind: 'documents';
  path: string;
  top: string;
  fields: DetailField[];
  rows: DocumentRow[];
}

/**
 * One entry of the ZIP, in the order it is written. The metadata files come last, so the files
 * found gone or damaged while the ZIP is written are left out of `documents.csv` and join the rows
 * of `left out.csv` known at the frozen moment.
 */
export type LaidOutEntry =
  | { kind: 'folder'; path: string }
  | LaidOutFile
  | LaidOutDocuments
  | LaidOutJson
  | { kind: 'leftOut'; path: string; rows: LeftOutRow[] }
  | LaidOutReadMe;

/** The whole ZIP: its top folder's name (the ZIP is named the same, plus `.zip`) and its entries. */
export interface ArchiveLayout {
  name: string;
  entries: LaidOutEntry[];
}

/**
 * `export.json` of `picture`, whose top folder is `name`: the export, and each document and
 * version with its details and its folder's path by `pathOf`, then `leftOut`, the rows known at
 * the frozen moment.
 */
function jsonEntry(
  picture: DetailedPicture,
  name: string,
  pathOf: (folderId: string | null) => string,
  leftOut: LeftOutRow[],
): LaidOutJson {
  const { details } = picture;
  return {
    kind: 'json',
    path: `${name}/export.json`,
    top: `${name}/`,
    about: {
      ...details.export,
      asOf: picture.asOf,
      name: picture.name,
      versions: picture.versions,
      tags: details.tags,
      fields: details.fields,
    },
    leftOut,
    documents: picture.documents.flatMap((document) => {
      const documentDetails = details.documents.get(document.id);
      if (!documentDetails) return [];
      return [
        {
          id: document.id,
          title: document.title,
          folder: pathOf(document.folderId),
          versionCount: document.versionCount,
          details: documentDetails,
          versions: document.versions.flatMap((version) => {
            const versionDetails = details.versions.get(version.id);
            if (!versionDetails) return [];
            return [
              {
                versionId: version.id,
                number: version.number,
                fileName: version.fileName,
                sizeBytes: version.sizeBytes,
                sha256: version.sha256,
                noText: version.noText,
                details: versionDetails,
              },
            ];
          }),
        },
      ];
    }),
  };
}

/**
 * Lays `picture` out: `PaperStack export - <organization, folder or Selection> - <YYYY-MM-DD>/`,
 * then `files/` and `text/` with the picture's folders, then each document's files (those at the
 * top straight in `files/`), each followed by its texts (`text/<same path> - file text.txt`, or
 * `- <plugin>.txt`), then `documents.csv`, `export.json`, `left out.csv` and `READ ME.txt`. Each document's
 * current file comes first, then its older ones newest first.
 */
export function layOutArchive(picture: DetailedPicture): ArchiveLayout {
  const names = nameArchive(picture);
  const name = names.top;
  const files = `${name}/files`;
  /** Folder `folderId`'s path inside `files/`, and `''` for the top. */
  const pathOf = (folderId: string | null) =>
    folderId === null ? '' : (names.folders.get(folderId) ?? '');
  const text = `${name}/text`;
  const entries: LaidOutEntry[] = [{ kind: 'folder', path: `${name}/` }];
  for (const tree of [files, text]) {
    entries.push({ kind: 'folder', path: `${tree}/` });
    for (const folder of picture.folders) {
      if (folder.inZip) entries.push({ kind: 'folder', path: `${tree}/${pathOf(folder.id)}/` });
    }
  }
  for (const document of picture.documents) {
    const current = document.versions.at(-1);
    const ordered = [...document.versions].reverse();
    for (const version of ordered) {
      const inFiles = names.files.get(version.id) ?? '';
      entries.push({
        kind: 'file',
        path: `${files}/${inFiles}`,
        storageKey: version.storageKey,
        versionId: version.id,
        sha256: version.sha256,
        documentId: document.id,
        leftOutAs: {
          title: document.title,
          folder: pathOf(document.folderId),
          olderVersion: version === current ? null : version.number,
        },
        lastOfDocument: version === ordered.at(-1),
        texts: version.texts.map((each) => ({
          path: `${text}/${inFiles}${textNameEnd(each)}`,
          plugin: each.plugin,
        })),
      });
    }
  }
  entries.push({
    kind: 'documents',
    path: `${name}/documents.csv`,
    top: `${name}/`,
    fields: picture.details.fields,
    rows: picture.documents.flatMap((document) => {
      const details = picture.details.documents.get(document.id);
      if (!details) return [];
      return [
        {
          documentId: document.id,
          title: document.title,
          folder: pathOf(document.folderId),
          currentVersion: document.versions.at(-1)?.number ?? 0,
          versionCount: document.versionCount,
          details,
        },
      ];
    }),
  });
  const leftOut = picture.leftOut.map((document) => ({
    title: document.title,
    folder: pathOf(document.folderId),
    reason: document.reason,
  }));
  entries.push(jsonEntry(picture, name, pathOf, leftOut));
  entries.push({
    kind: 'leftOut',
    path: `${name}/left out.csv`,
    rows: leftOut,
  });
  entries.push({
    kind: 'readMe',
    path: `${name}/READ ME.txt`,
    about: {
      ...picture.details.export,
      asOf: picture.asOf,
      name: picture.name,
      versions: picture.versions,
    },
    leftOut,
    changedNames: names.changed,
  });
  return { name, entries };
}
