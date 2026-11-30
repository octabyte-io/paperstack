import type { DetailedPicture } from '../export-details.js';
import type { LeftOutReason } from '../export-picture.js';
import type { ChangedName } from './archive-names.js';
import { formatVersion } from './format-version.js';
import type { LeftOutRow } from './left-out-csv.js';

// `READ ME.txt` (ADR 0131): the ZIP explaining itself to whoever opens it, without PaperStack.
// Plain text with CRLF line ends (and a byte order mark, so the Mac's Quick Look reads accents
// right). Like the other metadata files it is written once every file is, so its counts and its
// left-out lines hold the files found gone or damaged while the ZIP was written.

/** What the read-me says of the export itself. */
type ReadMeAbout = Pick<DetailedPicture, 'asOf' | 'name' | 'versions'> &
  DetailedPicture['details']['export'];

/** `READ ME.txt` as the layout places it. */
export interface LaidOutReadMe {
  kind: 'readMe';
  path: string;
  about: ReadMeAbout;
  /** The rows of `left out.csv` known at the frozen moment. */
  leftOut: LeftOutRow[];
  /** The folders and documents whose names in the ZIP differ from their own. */
  changedNames: ChangedName[];
}

/** What was written into the ZIP, counted once every file is. */
export interface WrittenCounts {
  /** Documents with at least one file in `files/`. */
  documents: number;
  /** Files in `files/`: one per version written. */
  files: number;
  /** Files in `text/`. */
  texts: number;
}

/** `moment` as the read-me writes it: `2026-11-07 14:03:12 UTC`. */
const written = (moment: Date) => {
  const iso = moment.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
};

/** A heading, underlined. */
const heading = (words: string) => ['', words, '-'.repeat(words.length)];

/** What was exported, as one sentence. */
function whatOf({ scope, name }: ReadMeAbout): string {
  if (scope === 'folder') return `the folder "${name}", with every folder inside it.`;
  if (scope === 'organization') {
    return `the whole organization "${name}", with every folder you can see.`;
  }
  return 'a selection of documents, each in its folders.';
}

/** The parts of the ZIP, each with what it is. */
const inside = [
  'READ ME.txt: this file.',
  'files/: each document\'s file, in the same folders as in PaperStack, named by the document\'s title. Its older versions sit beside it as "<Title> (version N).<ext>".',
  'text/: the words of each version, in the same folders as files/: "<file\'s name> - file text.txt" for the words read from its file, "<file\'s name> - <plugin>.txt" for the words a plugin (such as OCR) handed in. A version with no words has none.',
  'documents.csv: one row per document in files/, for spreadsheets such as Excel: its path in this ZIP, title, file name, description, folder, tags, one column per field, its versions, who uploaded it and when.',
  "export.json: the same as documents.csv and left out.csv, typed for tools, with each version's Change note, size, SHA-256 and text files, and the tags' and options' colors.",
  'left out.csv: the documents you can see in PaperStack that are not in files/, and why.',
  `The format version covers the whole ZIP: this layout, documents.csv, export.json (its "formatVersion") and left out.csv. It is raised only for a change that breaks tools reading them.`,
];

/** The lines saying what was left out and why, each counted from `rows`. */
function leftOutLines(rows: readonly LeftOutRow[]): string[] {
  const count = (reason: LeftOutReason) =>
    String(rows.filter((row) => row.reason === reason).length);
  return [
    `- Documents you may only view: ${count('view_only')}. Each is named in left out.csv; someone who may edit it can export it.`,
    `- Documents deleted for good while the export ran: ${count('deleted_while_running')}. Each is named in left out.csv.`,
    `- Files missing or damaged in storage: ${count('missing_or_damaged')}. Each is named in left out.csv; whoever runs the server can check its storage.`,
    '- Documents in the trash are never exported. Restore one from the trash to export it.',
    '- Plugin data (the records plugins keep in their own tables) and plugin settings are never exported. A backup of the server, made by whoever runs it, keeps them. What plugins wrote into documents (tags, values, titles and plugin text) is exported like everything else.',
    '- Documents and folders hidden from you are never exported, nor named anywhere in it.',
  ];
}

/** The lines naming each changed name, or saying there is none. */
function changedLines(changed: readonly ChangedName[]): string[] {
  if (changed.length === 0) return ['None: every folder and file is named as in PaperStack.'];
  return [
    'These names could not be used as they are on every computer (characters Windows refuses, names Windows keeps for itself, names too long), or clashed with another in the same folder ignoring case, so the ZIP names them differently:',
    ...changed.map(({ kind, original, name, folder }) => {
      const where = folder === '' ? 'files/' : `files/${folder}/`;
      return `- ${kind === 'folder' ? 'Folder' : 'Document'} "${original}" in ${where} is named "${name}".`;
    }),
  ];
}

/**
 * The whole of `READ ME.txt`: the format version; when, by whom, what and which versions were
 * exported, as of when; what each part of the ZIP is; the counts from `counts`; what was left
 * out and why, from the rows known at the frozen moment and `vanished`; the changed names; and
 * the tip for very large exports on a Mac.
 */
export function readMe(
  entry: LaidOutReadMe,
  counts: WrittenCounts,
  vanished: readonly LeftOutRow[],
): string {
  const { about } = entry;
  const leftOut = [...entry.leftOut, ...vanished];
  const lines = [
    'PaperStack export',
    '=================',
    '',
    `Format version: ${String(formatVersion)}`,
    `Exported by ${about.startedBy.name} (${about.startedBy.email}) on ${written(about.startedAt)}.`,
    `What: ${whatOf(about)}`,
    `Versions: ${about.versions === 'all' ? 'all versions' : 'only the current version'} of each document.`,
    `As of ${written(about.asOf)}: changes made in PaperStack after that moment are not in it.`,
    ...heading('What is inside'),
    ...inside,
    ...heading('Counts'),
    `Documents in files/: ${String(counts.documents)}`,
    `Files in files/: ${String(counts.files)} (one per version)`,
    `Files in text/: ${String(counts.texts)}`,
    `Left out: ${String(leftOut.length)} (listed in left out.csv)`,
    ...heading('What is left out, and why'),
    ...leftOutLines(leftOut),
    ...heading('Changed names'),
    ...changedLines(entry.changedNames),
    ...heading('Very large exports on a Mac'),
    "An export of 4 GB or more, or of 65,535 files and folders or more, is a ZIP64 file, which the Mac's Archive Utility may fail to open. Use The Unarchiver or 7-Zip instead.",
  ];
  return `\uFEFF${lines.map((line) => `${line}\r\n`).join('')}`;
}
