import { extname } from 'node:path';

// The name rule of the export archive (ADR 0131): every folder and file name in the ZIP comes from
// here, so the ZIP unpacks without errors on Windows and macOS, and the same picture always gives
// the same names. Lengths are counted in UTF-16 code units, as Windows counts them, and a name is
// only ever cut between two characters as people see them (grapheme clusters), so an emoji or an
// accented letter is never split.

/** The longest name of one folder or file. */
const nameLimit = 100;
/** The longest path in the ZIP, top folder included, leaving room for where it is unpacked. */
const pathLimit = 200;
/** How short a name's own part may get when a path is too long; a shorter name is kept whole. */
const shortest = 5;
/** The longest extension kept whole. */
const extensionLimit = 20;
const topPrefix = 'PaperStack export - ';
/** Where the stored files sit in the top folder. */
const filesFolder = 'files';

/** Characters Windows refuses in a name, and control characters. */
// eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
const refused = /[<>:"/\\|?*\u0000-\u001f\u007f]/gu;
/** Names Windows keeps for devices, whatever follows a dot and whatever the case. */
const reserved = new Set(
  [
    'CON',
    'PRN',
    'AUX',
    'NUL',
    'CONIN$',
    'CONOUT$',
    ...['COM', 'LPT'].flatMap((port) =>
      ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '¹', '²', '³'].map(
        (digit) => `${port}${digit}`,
      ),
    ),
  ].map((name) => name.toLowerCase()),
);

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** `text` in one form (NFC) with refused characters as `-`, and no trailing dots or spaces. */
const cleaned = (text: string) =>
  text
    .toWellFormed()
    .normalize('NFC')
    .replace(refused, '-')
    .replace(/[. ]+$/u, '');

/** `text` cut to at most `room` code units, between characters, keeping at least its first one. */
function cut(text: string, room: number): string {
  let kept = '';
  for (const { segment } of graphemes.segment(text)) {
    if (kept !== '' && kept.length + segment.length > room) break;
    kept += segment;
  }
  return kept;
}

/** Whether Windows keeps `name` for a device: its part before the first dot, trailing spaces dropped. */
const isReserved = (name: string) =>
  reserved.has((name.split('.')[0] ?? '').trimEnd().toLowerCase());

/** `text` as the own part of a name of at most `room` code units: cleaned, cut, never reserved. */
function ownPart(text: string, room: number): string {
  const part = cleaned(cut(cleaned(text), room)) || '_';
  return isReserved(part) ? cut(`_${part}`, room) : part;
}

/** A version's own extension, cleaned (`.pdf`), or none. */
function extensionOf(fileName: string): string {
  const extension = cleaned(extname(fileName).slice(1));
  return extension === '' ? '' : `.${cut(extension, extensionLimit)}`;
}

/** How names (already in one form, NFC) are compared: ignoring case, as Windows and macOS do. */
const keyOf = (name: string) => name.toUpperCase().toLowerCase();

/** The names already given in one folder of the ZIP. */
class FolderNames {
  private readonly taken = new Set<string>();

  /**
   * Claims `text` as the own part of names ending in each of `tails`, in at most `limit` code
   * units: the first of `text`, `text (2)`, `text (3)`, … with every one of its names still free,
   * cut further to make room for the number. Gives back the own part with its number.
   */
  claim(text: string, tails: readonly string[], limit: number): string {
    const longestTail = Math.max(...tails.map((tail) => tail.length));
    for (let number = 1; ; number++) {
      const clash = number === 1 ? '' : ` (${String(number)})`;
      const own = `${ownPart(text, limit - longestTail - clash.length)}${clash}`;
      const keys = tails.map((tail) => keyOf(`${own}${tail}`));
      if (keys.every((key) => !this.taken.has(key))) {
        for (const key of keys) this.taken.add(key);
        return own;
      }
    }
  }
}

/** What naming needs of a folder of the picture. */
interface NamedFolder {
  id: string;
  /** `null` for a folder straight in `files/`. */
  parentId: string | null;
  name: string;
}

/** A text of a version: its file text (`plugin` null), or the text of the plugin named `plugin`. */
interface NamedText {
  plugin: string | null;
}

/**
 * How the name of a version's text file under `text/` ends after its file's name:
 * ` - file text.txt` for its file text, ` - <plugin's fixed name>.txt` for a plugin's text. A
 * plugin's fixed name holds no space, so no two text files' names can be the same.
 */
export const textNameEnd = ({ plugin }: NamedText): string => ` - ${plugin ?? 'file text'}.txt`;

/** What naming needs of a document of the picture: its versions oldest first, the current one last. */
interface NamedDocument {
  title: string;
  /** `null` for a document straight in `files/`. */
  folderId: string | null;
  versions: readonly {
    id: string;
    number: number;
    fileName: string;
    /** Its texts that hold words, each a file under `text/`. */
    texts: readonly NamedText[];
  }[];
}

/** What naming needs of the frozen picture: folders each before its sub-folders, documents oldest first. */
export interface NamedPicture {
  asOf: Date;
  /** What is exported: the folder's or organization's name, or `Selection`. */
  name: string;
  folders: readonly NamedFolder[];
  documents: readonly NamedDocument[];
}

/** A folder or document whose name in the ZIP is not its own, for the read-me to list. */
export interface ChangedName {
  kind: 'folder' | 'document';
  /** The folder's name or the document's title. */
  original: string;
  /** Its name in the ZIP: the folder's, or the document's current file's. */
  name: string;
  /** The path inside `files/` of the folder it sits in; `''` straight in `files/`. */
  folder: string;
}

/** Every name of one export's ZIP. */
interface ArchiveNames {
  /** The top folder: `PaperStack export - <what> - <YYYY-MM-DD>`; the ZIP is named the same. */
  top: string;
  /** Each folder's path inside `files/`, by folder id. */
  folders: ReadonlyMap<string, string>;
  /** Each version's file's path inside `files/`, by version id. */
  files: ReadonlyMap<string, string>;
  /** The folders, then the documents, whose names in the ZIP differ from their own. */
  changed: ChangedName[];
}

/** The key of what sits straight in `files/`. */
const filesTop = '';

/** The name ends of a document's files, one per version in its order: ` (version N).<ext>`, the current one's just `.<ext>`. */
const fileTailsOf = ({ versions }: NamedDocument) =>
  versions.map((version, index) =>
    index === versions.length - 1
      ? extensionOf(version.fileName)
      : ` (version ${String(version.number)})${extensionOf(version.fileName)}`,
  );

/**
 * Every name end a document claims: its files' (as {@link fileTailsOf}), then its text files'
 * (each file's end plus {@link textNameEnd}). Its text files' names are claimed beside its files'
 * so they keep to the same limits, are never cut, and clash with nothing in `text/`.
 */
function tailsOf(document: NamedDocument): string[] {
  const files = fileTailsOf(document);
  return [
    ...files,
    ...document.versions.flatMap((version, index) =>
      version.texts.map((text) => `${files[index] ?? ''}${textNameEnd(text)}`),
    ),
  ];
}

/** The fewest code units `text` (plus `tail`) can be shortened to. */
const fewest = (text: string, tail = '') =>
  Math.min(cleaned(text).length || 1, shortest) + tail.length;

/**
 * For each folder (and the top), the fewest code units its path must leave below it: the longest
 * way down through its sub-folders to a document's file, every name there shortened as far as
 * the rule lets it.
 */
function roomBelowEach(picture: NamedPicture): Map<string, number> {
  const below = new Map<string, number>();
  const raise = (folderId: string | null, room: number) => {
    const key = folderId ?? filesTop;
    below.set(key, Math.max(below.get(key) ?? 0, room));
  };
  for (const document of picture.documents) {
    const tails = tailsOf(document);
    const longestTail = tails.reduce((longest, tail) =>
      tail.length > longest.length ? tail : longest,
    );
    raise(document.folderId, 1 + fewest(document.title, longestTail));
  }
  // Sub-folders come after their parents, so walking backwards settles each before its parent.
  for (const folder of [...picture.folders].reverse()) {
    raise(folder.parentId, 1 + fewest(folder.name) + (below.get(folder.id) ?? 0));
  }
  return below;
}

/**
 * Names everything in the ZIP of `picture`. In each folder its sub-folders claim their names
 * first, then its documents oldest first; names that clash ignoring case are numbered ` (2)`,
 * ` (3)`, … and a document's files all carry the same number. A path that would pass 200 code
 * units has its deepest names shortened first: each folder keeps its name unless what lies below
 * it would not fit even at its shortest.
 */
export function nameArchive(picture: NamedPicture): ArchiveNames {
  const below = roomBelowEach(picture);
  const day = picture.asOf.toISOString().slice(0, 10);
  const topTail = ` - ${day}`;
  const fitting = (used: number, room: number, least: number) =>
    Math.max(Math.min(nameLimit, pathLimit - used - room), least);
  const topLimit = fitting(
    `/${filesFolder}`.length,
    below.get(filesTop) ?? 0,
    topPrefix.length + shortest + topTail.length,
  );
  const top = `${new FolderNames().claim(`${topPrefix}${picture.name}`, [topTail], topLimit)}${topTail}`;
  /** Each folder's path inside `files/`, and how long its whole path in the ZIP is. */
  const folders = new Map<string, string>();
  const used = (folderId: string | null) =>
    `${top}/${filesFolder}`.length +
    (folderId === null ? 0 : 1 + (folders.get(folderId) ?? '').length);
  const pathOf = (folderId: string | null) =>
    folderId === null ? '' : (folders.get(folderId) ?? '');
  const inFolder = (folderId: string | null, name: string) =>
    folderId === null ? name : `${pathOf(folderId)}/${name}`;
  const taken = new Map<string, FolderNames>();
  const namesIn = (folderId: string | null) => {
    const key = folderId ?? filesTop;
    const names = taken.get(key) ?? new FolderNames();
    taken.set(key, names);
    return names;
  };
  const changedFolders: ChangedName[] = [];
  for (const folder of picture.folders) {
    const limit = fitting(
      used(folder.parentId) + 1,
      below.get(folder.id) ?? 0,
      fewest(folder.name),
    );
    const name = namesIn(folder.parentId).claim(folder.name, [''], limit);
    if (name !== folder.name.normalize('NFC')) {
      changedFolders.push({
        kind: 'folder',
        original: folder.name,
        name,
        folder: pathOf(folder.parentId),
      });
    }
    folders.set(folder.id, inFolder(folder.parentId, name));
  }
  const files = new Map<string, string>();
  const changedDocuments: ChangedName[] = [];
  for (const document of picture.documents) {
    // `text/` is one shorter than `files/`, so a text file's path fits where its name does.
    const own = namesIn(document.folderId).claim(
      document.title,
      tailsOf(document),
      fitting(used(document.folderId) + 1, 0, 0),
    );
    const tails = fileTailsOf(document);
    document.versions.forEach((version, index) => {
      files.set(version.id, inFolder(document.folderId, `${own}${tails[index] ?? ''}`));
    });
    if (own !== document.title.normalize('NFC')) {
      changedDocuments.push({
        kind: 'document',
        original: document.title,
        name: `${own}${tails.at(-1) ?? ''}`,
        folder: pathOf(document.folderId),
      });
    }
  }
  return { top, folders, files, changed: [...changedFolders, ...changedDocuments] };
}

// The cell rule of the archive's CSV files (`documents.csv`, `left out.csv`), beside the name rule
// so both are checked by one small table: Excel opens them with accents right and never runs a
// cell as a formula.

/** What a spreadsheet would read as the start of a formula. */
const formulaStart = /^[=+\-@\t\r]/u;

/** One CSV cell: quoted, its quotes doubled, with `'` before anything a spreadsheet reads as a formula. */
export const csvCell = (value: string): string => {
  const guarded = formulaStart.test(value) ? `'${value}` : value;
  return `"${guarded.replaceAll('"', '""')}"`;
};

/** A whole CSV file: a UTF-8 byte order mark, then each line's cells, every line ended by CRLF. */
export const csvFile = (lines: readonly (readonly string[])[]): string =>
  `\uFEFF${lines.map((line) => `${line.map(csvCell).join(',')}\r\n`).join('')}`;
