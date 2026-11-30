// The Office reader, for the file text reader: reads the text of an Office or OpenDocument file, a
// zip of XML parts, by reading only the parts named by its layout. A zip whose declared sizes or
// number of entries are over a limit is refused before anything is inflated, so a zip bomb dressed
// up as an Office file can't fill memory or disk. Plain JavaScript, like the reader that runs it.
import { SaxesParser } from 'saxes';
import yauzl from 'yauzl';

/** The most entries a zip may hold. */
const entryLimit = 10_000;

/** The most all a zip's entries together may claim to inflate to: 1 GB. */
const declaredSizeLimit = 1024 * 1024 * 1024;

/**
 * How the text of one kind of Office file is read: which of its parts, in which order, and how
 * their XML becomes text. Elements are named by their local name, without their prefix.
 * @typedef {object} OfficeLayout
 * @property {(names: readonly string[]) => string[]} parts the parts to read, in reading order, of
 *   all the names in the zip
 * @property {ReadonlySet<string>} text elements whose text is kept, with all inside them
 * @property {ReadonlySet<string>} skipped elements left out with all inside them, even inside a
 *   text element
 * @property {ReadonlyMap<string, string>} breaks what the end of an element adds, such as a line
 *   break after a paragraph
 */

/**
 * The zip's entries, refused when there are too many of them or when together they claim to
 * inflate to more than the limit, before any is inflated.
 * @param {Buffer} file
 * @returns {Promise<{ zip: yauzl.ZipFile, entries: yauzl.Entry[] }>}
 */
async function openZip(file) {
  /** @type {yauzl.ZipFile} */
  const zip = await new Promise((resolve, reject) => {
    yauzl.fromBuffer(file, { lazyEntries: true }, (error, opened) => {
      if (error) reject(error);
      else resolve(opened);
    });
  });
  if (zip.entryCount > entryLimit) {
    throw new Error(
      `Its zip holds ${String(zip.entryCount)} entries, over the ${String(entryLimit)} allowed.`,
    );
  }
  /** @type {yauzl.Entry[]} */
  const entries = await new Promise((resolve, reject) => {
    /** @type {yauzl.Entry[]} */
    const found = [];
    zip.on('entry', (/** @type {yauzl.Entry} */ entry) => {
      found.push(entry);
      zip.readEntry();
    });
    zip.on('end', () => {
      resolve(found);
    });
    zip.on('error', reject);
    zip.readEntry();
  });
  const declared = entries.reduce((sum, entry) => sum + entry.uncompressedSize, 0);
  if (declared > declaredSizeLimit) {
    throw new Error(
      `Its zip claims to inflate to ${String(declared)} bytes, over the size of ${String(declaredSizeLimit)} allowed.`,
    );
  }
  return { zip, entries };
}

/**
 * What reading an XML part does on each element's start and end and on each piece of text in it.
 * Elements are named by their local name, without their prefix.
 * @typedef {object} XmlEvents
 * @property {(name: string, attributes: Record<string, string>) => void} open
 * @property {(name: string) => void} close
 * @property {(value: string) => void} text
 */

/**
 * Reads one XML part of the zip, element by element.
 * @param {yauzl.ZipFile} zip
 * @param {yauzl.Entry} entry
 * @param {XmlEvents} events
 * @returns {Promise<void>}
 */
async function readPart(zip, entry, events) {
  /** @type {import('node:stream').Readable} */
  const stream = await new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, opened) => {
      if (error) reject(error);
      else resolve(opened);
    });
  });
  const parser = new SaxesParser();
  /** @param {string} name */
  const localName = (name) => name.slice(name.indexOf(':') + 1);
  parser.on('opentag', (tag) => {
    events.open(localName(tag.name), /** @type {Record<string, string>} */ (tag.attributes));
  });
  parser.on('closetag', (tag) => {
    events.close(localName(tag.name));
  });
  parser.on('text', events.text);
  parser.on('cdata', events.text);
  // A character may be split between two chunks of bytes, so the stream decodes them.
  stream.setEncoding('utf8');
  for await (const chunk of stream) parser.write(String(chunk));
  parser.close();
}

/**
 * The text of one XML part, as the layout reads it.
 * @param {yauzl.ZipFile} zip
 * @param {yauzl.Entry} entry
 * @param {OfficeLayout} layout
 * @returns {Promise<string>}
 */
async function partText(zip, entry, layout) {
  let inText = 0;
  let inSkipped = 0;
  let text = '';
  await readPart(zip, entry, {
    open: (name) => {
      if (layout.skipped.has(name)) inSkipped++;
      if (layout.text.has(name)) inText++;
    },
    close: (name) => {
      if (inSkipped === 0) text += layout.breaks.get(name) ?? '';
      if (layout.skipped.has(name)) inSkipped--;
      if (layout.text.has(name)) inText--;
    },
    text: (value) => {
      if (inText > 0 && inSkipped === 0) text += value;
    },
  });
  return text;
}

/**
 * The text of a zip's parts, read by `read` once the zip's guards let it be opened.
 * @param {(zip: yauzl.ZipFile, byName: ReadonlyMap<string, yauzl.Entry>) => Promise<string>} read
 * @returns {(file: Buffer) => Promise<string>}
 */
function zipReader(read) {
  return async (file) => {
    const { zip, entries } = await openZip(file);
    try {
      return await read(zip, new Map(entries.map((entry) => [entry.fileName, entry])));
    } finally {
      zip.close();
    }
  };
}

/**
 * A reader of one kind of Office file: its text, each part read in turn, a line apart.
 * @param {OfficeLayout} layout
 * @returns {(file: Buffer) => Promise<string>}
 */
function officeReader(layout) {
  return zipReader(async (zip, byName) => {
    const texts = [];
    for (const name of layout.parts([...byName.keys()])) {
      const entry = byName.get(name);
      if (entry) texts.push(await partText(zip, entry, layout));
    }
    return texts.join('\n');
  });
}

/**
 * The names matching `pattern`, in their number order (`header2.xml` before `header10.xml`).
 * @param {readonly string[]} names
 * @param {RegExp} pattern
 */
function partsLike(names, pattern) {
  return names
    .filter((name) => pattern.test(name))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

/**
 * Word (DOCX): the headers, the body, its footnotes and endnotes, then the footers. Only the text of
 * runs counts: comments live in parts never read, tracked changes (deleted and inserted text) and
 * a text box's fallback copy are left out, and so are paragraph and run properties, whose tab
 * stops are not tabs.
 */
export const wordText = officeReader({
  parts: (names) => [
    ...partsLike(names, /^word\/header\d*\.xml$/),
    'word/document.xml',
    'word/footnotes.xml',
    'word/endnotes.xml',
    ...partsLike(names, /^word\/footer\d*\.xml$/),
  ],
  text: new Set(['t']),
  skipped: new Set(['del', 'ins', 'moveFrom', 'moveTo', 'Fallback', 'pPr', 'rPr']),
  breaks: new Map([
    ['tab', '\t'],
    ['br', '\n'],
    ['cr', '\n'],
    ['p', '\n'],
  ]),
});

/**
 * The shared strings of an Excel workbook, which its cells point at by number. A string's phonetic
 * reading (`rPh`) is not part of it.
 * @param {yauzl.ZipFile} zip
 * @param {yauzl.Entry | undefined} entry
 * @returns {Promise<string[]>}
 */
async function sharedStrings(zip, entry) {
  /** @type {string[]} */
  const strings = [];
  if (!entry) return strings;
  let current = '';
  let inText = 0;
  let inPhonetic = 0;
  await readPart(zip, entry, {
    open: (name) => {
      if (name === 'si') current = '';
      if (name === 't') inText++;
      if (name === 'rPh') inPhonetic++;
    },
    close: (name) => {
      if (name === 'si') strings.push(current);
      if (name === 't') inText--;
      if (name === 'rPh') inPhonetic--;
    },
    text: (value) => {
      if (inText > 0 && inPhonetic === 0) current += value;
    },
  });
  return strings;
}

/**
 * The text of one Excel worksheet: each cell's value as stored, a tab apart, a row to a line. A
 * cell of a shared string (`t="s"`) holds its number; every other value is kept as written, so a
 * date stays its serial number. Formulas and phonetic readings are left out.
 * @param {yauzl.ZipFile} zip
 * @param {yauzl.Entry} entry
 * @param {readonly string[]} strings
 * @returns {Promise<string>}
 */
async function worksheetText(zip, entry, strings) {
  let text = '';
  let cellType = '';
  let value = '';
  let inValue = 0;
  let inSkipped = 0;
  await readPart(zip, entry, {
    open: (name, attributes) => {
      if (name === 'c') {
        cellType = attributes.t ?? '';
        value = '';
      }
      if (name === 'v' || name === 't') inValue++;
      if (name === 'f' || name === 'rPh') inSkipped++;
    },
    close: (name) => {
      if (name === 'c') {
        text += `${cellType === 's' ? (strings[Number(value)] ?? '') : value}\t`;
      }
      if (name === 'row') text += '\n';
      if (name === 'v' || name === 't') inValue--;
      if (name === 'f' || name === 'rPh') inSkipped--;
    },
    text: (piece) => {
      if (inValue > 0 && inSkipped === 0) value += piece;
    },
  });
  return text;
}

/**
 * Excel (XLSX): every worksheet in turn, hidden ones too. Comments, charts and pictures live in
 * parts never read.
 */
export const sheetText = zipReader(async (zip, byName) => {
  const strings = await sharedStrings(zip, byName.get('xl/sharedStrings.xml'));
  const texts = [];
  for (const name of partsLike([...byName.keys()], /^xl\/worksheets\/sheet\d*\.xml$/)) {
    const entry = byName.get(name);
    if (entry) texts.push(await worksheetText(zip, entry, strings));
  }
  return texts.join('\n');
});

/**
 * PowerPoint (PPTX): every slide, then every slide's speaker notes. Comments live in parts never
 * read, and an image's description is an attribute, never text.
 */
export const slidesText = officeReader({
  parts: (names) => [
    ...partsLike(names, /^ppt\/slides\/slide\d*\.xml$/),
    ...partsLike(names, /^ppt\/notesSlides\/notesSlide\d*\.xml$/),
  ],
  text: new Set(['t']),
  skipped: new Set(['Fallback', 'pPr', 'rPr']),
  breaks: new Map([
    ['br', '\n'],
    ['p', '\n'],
  ]),
});

/**
 * OpenDocument (ODT, ODS, ODP): the body of `content.xml`, with a presentation's notes. Comments
 * (annotations), tracked changes and images' titles and descriptions are left out.
 */
export const openDocumentText = officeReader({
  parts: () => ['content.xml'],
  text: new Set(['body']),
  skipped: new Set(['annotation', 'tracked-changes', 'title', 'desc', 'binary-data']),
  breaks: new Map([
    ['p', '\n'],
    ['h', '\n'],
    ['line-break', '\n'],
    ['tab', '\t'],
    ['s', ' '],
    ['table-cell', '\t'],
  ]),
});
