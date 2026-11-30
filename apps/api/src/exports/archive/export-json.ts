import type {
  DetailedPicture,
  DetailField,
  DetailValue,
  DocumentDetails,
  VersionDetails,
} from '../export-details.js';
import type { NoTextReason } from '../export-version-texts.js';
import { formatVersion } from './format-version.js';
import type { LeftOutRow } from './left-out-csv.js';

// `export.json` (ADR 0131): the same data as `documents.csv` and `left out.csv`, typed for tools
// that check or import the export, plus what the CSVs leave out (each version's Change note, size,
// SHA-256 and text files, the tags' and options' colors, the users' emails). Like the CSVs, it is
// written once every file is, so it lists only the files written and every one left out.

/** One version of a document as the layout places it, before its file is written. */
interface JsonVersion {
  versionId: string;
  number: number;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  /** Why it has no text, as frozen; `null` when it has some. */
  noText: NoTextReason | null;
  details: VersionDetails;
}

/** One document of the picture, its versions oldest first. */
interface JsonDocument {
  id: string;
  title: string;
  /** Its folder's path inside `files/`; `''` at the top. */
  folder: string;
  versionCount: number;
  details: DocumentDetails;
  versions: JsonVersion[];
}

/** What `export.json` says of the export itself. */
type JsonAbout = Pick<DetailedPicture, 'asOf' | 'name' | 'versions'> &
  DetailedPicture['details']['export'] &
  Pick<DetailedPicture['details'], 'tags' | 'fields'>;

/** `export.json` as the layout places it: what it says of the export and of each document. */
export interface LaidOutJson {
  kind: 'json';
  path: string;
  /** The top folder's path, which the paths it lists are written inside of. */
  top: string;
  about: JsonAbout;
  documents: JsonDocument[];
  /** The rows of `left out.csv` known at the frozen moment. */
  leftOut: LeftOutRow[];
}

/** A version's file once written: its path in the ZIP, and the paths of its text files written. */
export interface WrittenVersion {
  path: string;
  texts: string[];
}

/**
 * `value` of `field` as typed JSON: a select field's one option by name, a multi-select field's
 * options by name, users by name and email, a yes/no answer as a boolean, anything else as text
 * (a number as its exact decimal, so no digit is lost).
 */
function typed(field: DetailField, value: DetailValue) {
  if (field.type === 'select' && typeof value === 'object') return value[0] ?? null;
  return value;
}

/** A field as listed: its options only for a select or multi-select field. */
function listedField({ options, ...field }: DetailField) {
  return field.type === 'select' || field.type === 'multi_select' ? { ...field, options } : field;
}

/** `document` as listed, with only its versions written, oldest first; none when none was. */
function listedDocument(
  document: JsonDocument,
  { fields }: JsonAbout,
  written: ReadonlyMap<string, WrittenVersion>,
  inside: (path: string) => string,
) {
  const versions = document.versions.flatMap((version) => {
    const file = written.get(version.versionId);
    if (!file) return [];
    const texts = file.texts.map(inside);
    return [
      {
        number: version.number,
        fileName: version.fileName,
        changeNote: version.details.changeNote,
        restoredFrom: version.details.restoredFrom,
        sizeBytes: version.sizeBytes,
        sha256: version.sha256,
        uploadedBy: version.details.uploadedBy,
        uploadedAt: version.details.uploadedAt.toISOString(),
        path: inside(file.path),
        texts,
        // Words found gone when their turn came are none.
        noText: texts.length > 0 ? null : (version.noText ?? 'no_words'),
      },
    ];
  });
  if (versions.length === 0) return [];
  const { details } = document;
  return [
    {
      id: document.id,
      title: document.title,
      fileName: details.fileName,
      description: details.description,
      folder: document.folder,
      tags: details.tags,
      values: fields.flatMap((field) => {
        const value = details.values.get(field.id);
        return value === undefined ? [] : [{ field: field.name, value: typed(field, value) }];
      }),
      versionCount: document.versionCount,
      versions,
    },
  ];
}

/**
 * The whole of `export.json`: the export, then each document with a file written and each of its
 * versions written, then the rows of `left out.csv`: those known at the frozen moment, then
 * `vanished`, found gone or damaged while the ZIP was written. Paths are inside the top folder
 * (`files/…`, `text/…`).
 */
export function exportJson(
  entry: LaidOutJson,
  written: ReadonlyMap<string, WrittenVersion>,
  vanished: readonly LeftOutRow[],
): string {
  const inside = (path: string) => path.slice(entry.top.length);
  const { about } = entry;
  return `${JSON.stringify(
    {
      formatVersion,
      startedAt: about.startedAt.toISOString(),
      asOf: about.asOf.toISOString(),
      startedBy: about.startedBy,
      scope: about.scope,
      name: about.name,
      versions: about.versions,
      tags: about.tags,
      fields: about.fields.map(listedField),
      documents: entry.documents.flatMap((document) =>
        listedDocument(document, about, written, inside),
      ),
      leftOut: [...entry.leftOut, ...vanished],
    },
    null,
    2,
  )}\n`;
}
