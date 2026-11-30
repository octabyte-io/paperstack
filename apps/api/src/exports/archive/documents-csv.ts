import type { DetailField, DetailValue, DocumentDetails } from '../export-details.js';
import { csvFile } from './archive-names.js';

// `documents.csv` (ADR 0131): one row per document with a file in `files/`, written by the CSV cell
// rule (archive-names.ts) so Excel opens it with accents right, sorts and filters it, and never
// runs a cell as a formula.

/** One document as `documents.csv` lists it. */
export interface DocumentRow {
  documentId: string;
  title: string;
  /** Its folder's path inside `files/`; `''` at the top. */
  folder: string;
  currentVersion: number;
  /** Every version it has, even with "Current version only". */
  versionCount: number;
  details: DocumentDetails;
}

/** A document row once its files are written: where its newest file written sits in the ZIP. */
export type WrittenRow = DocumentRow & { path: string };

/** `value` as one cell: names `; `-joined, a yes/no answer as Yes or No, anything else plainly. */
function cellOf(value: DetailValue | undefined): string {
  if (value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') return value;
  return value.map((each) => (typeof each === 'string' ? each : each.name)).join('; ');
}

/**
 * The whole of `documents.csv`, its header first, then `rows` in order: one column per field of
 * `fields` in the organization's order. Paths are inside the top folder (`files/…`), beside it.
 */
export function documentsCsv(fields: readonly DetailField[], rows: readonly WrittenRow[]): string {
  return csvFile([
    [
      'Path in ZIP',
      'Title',
      'File name',
      'Description',
      'Folder',
      'Tags',
      ...fields.map(({ name }) => name),
      'Current version',
      'Number of versions',
      'Uploaded by',
      'Uploaded at',
      'Last changed at',
    ],
    ...rows.map(({ path, title, folder, currentVersion, versionCount, details }) => [
      path,
      title,
      details.fileName,
      details.description,
      folder,
      details.tags.join('; '),
      ...fields.map(({ id }) => cellOf(details.values.get(id))),
      String(currentVersion),
      String(versionCount),
      details.uploadedBy,
      details.uploadedAt.toISOString(),
      details.changedAt.toISOString(),
    ]),
  ]);
}
