// Sample Office files for file text tests, built here as zips so no binary file is checked in. Each
// hides marker words that are not in its file name. Shared through test-files.js.
import { Buffer } from 'node:buffer';
import { crc32, deflateRawSync } from 'node:zlib';

/**
 * One file inside a sample zip.
 * @typedef {object} ZipEntry
 * @property {string} name its path inside the zip, such as `word/document.xml`
 * @property {string} text what it holds, written as UTF-8
 * @property {boolean} [compress] whether it is stored compressed (deflated), as most Office parts are
 * @property {number} [declaredSize] the size it claims once inflated, when that is meant to lie
 */

/**
 * A zip of the entries, in order. A zip's numbers are little-endian; each entry has a local header
 * before its bytes, and the central directory at the end lists them all again.
 * @param {readonly ZipEntry[]} entries
 * @returns {Buffer}
 */
function zipOf(entries) {
  /** @type {Buffer[]} */
  const locals = [];
  /** @type {Buffer[]} */
  const directory = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.from(entry.text, 'utf8');
    const stored = entry.compress ? deflateRawSync(data) : data;
    // Version needed, flags, method, time, date (1 January 1980), CRC, sizes, name length.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(entry.compress ? 8 : 0, 4);
    common.writeUInt16LE(0x21, 8);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(stored.length, 14);
    common.writeUInt32LE(entry.declaredSize ?? data.length, 18);
    common.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([signature(0x04034b50), common, name, stored]);
    // Made by, the shared fields, then comment length, disk, attributes and the local offset.
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    directory.push(Buffer.concat([signature(0x02014b50), uint16(20), common, tail, name]));
    locals.push(local);
    offset += local.length;
  }
  const directoryBytes = Buffer.concat(directory);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(entries.length, 4);
  end.writeUInt16LE(entries.length, 6);
  end.writeUInt32LE(directoryBytes.length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...locals, directoryBytes, signature(0x06054b50), end]);
}

/** @param {number} value */
function signature(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

/** @param {number} value */
function uint16(value) {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16LE(value);
  return bytes;
}

const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

/** The parts list of a Word file, uncompressed and first, as Word writes it. */
const wordContentTypes = {
  name: '[Content_Types].xml',
  text:
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>',
};

/** The package relationships, pointing at the main document part. */
const wordRelationships = {
  name: '_rels/.rels',
  text:
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>',
  compress: true,
};

/**
 * A Word XML part: its root element holding `inner`.
 * @param {string} root such as `w:document`
 * @param {string} inner
 */
function wordPart(root, inner) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><${root} xmlns:w="${wordNamespace}">${inner}</${root}>`;
}

/**
 * A Word paragraph of one run of text.
 * @param {string} text
 */
function paragraph(text) {
  return `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

/**
 * A Word file (DOCX) of a body and its parts, some compressed, as zips of XML parts.
 * @param {string} body the inner XML of `w:body`
 * @param {readonly ZipEntry[]} parts the other parts
 * @returns {Buffer}
 */
function wordFileOf(body, parts) {
  return zipOf([
    wordContentTypes,
    wordRelationships,
    {
      name: 'word/document.xml',
      text: wordPart('w:document', `<w:body>${body}</w:body>`),
      compress: true,
    },
    ...parts,
  ]);
}

/**
 * A Word file (DOCX) with a marker word in each place its text is read from: "marigold" in the
 * body (beside a table cell holding "saffron" and a tab before "juniper"), "lighthouse" in a
 * header, "quartz" in a footer, "nightingale" in a footnote and "obsidian" in an endnote.
 * @returns {Buffer}
 */
export function wordFile() {
  return wordFileOf(
    paragraph('Lease agreement for the marigold cottage') +
      '<w:p><w:r><w:t>Garden</w:t><w:tab/><w:t>juniper</w:t></w:r></w:p>' +
      '<w:tbl><w:tr><w:tc>' +
      paragraph('saffron') +
      '</w:tc></w:tr></w:tbl>',
    [
      {
        name: 'word/header1.xml',
        text: wordPart('w:hdr', paragraph('Reference lighthouse 42')),
        compress: true,
      },
      { name: 'word/footer1.xml', text: wordPart('w:ftr', paragraph('Printed on quartz paper')) },
      {
        name: 'word/footnotes.xml',
        text: wordPart(
          'w:footnotes',
          '<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>' +
            `<w:footnote w:id="1">${paragraph('As the nightingale sang')}</w:footnote>`,
        ),
        compress: true,
      },
      {
        name: 'word/endnotes.xml',
        text: wordPart(
          'w:endnotes',
          `<w:endnote w:id="1">${paragraph('See obsidian')}</w:endnote>`,
        ),
      },
    ],
  );
}

/**
 * A Word file (DOCX) whose body says "orchard", with words that are not its real text: "walrus" in
 * a comment, "turnip" deleted and "zeppelin" inserted as tracked changes, "pelican" as an image's
 * description, and "kestrel" in a text box's fallback copy.
 * @returns {Buffer}
 */
export function wordFileWithRevisions() {
  return wordFileOf(
    '<w:p><w:commentRangeStart w:id="0"/><w:r><w:t>The orchard </w:t></w:r>' +
      '<w:del w:id="1" w:author="Ann"><w:r><w:delText>turnip </w:delText></w:r></w:del>' +
      '<w:ins w:id="2" w:author="Ann"><w:r><w:t>zeppelin </w:t></w:r></w:ins>' +
      '<w:r><w:t>harvest</w:t></w:r><w:commentRangeEnd w:id="0"/>' +
      '<w:r><w:commentReference w:id="0"/></w:r></w:p>' +
      '<w:p><w:r><w:drawing><wp:docPr xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" id="1" name="Picture" descr="pelican"/></w:drawing></w:r></w:p>' +
      '<w:p><w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
      '<mc:Choice Requires="wps"><w:t>boxed</w:t></mc:Choice>' +
      '<mc:Fallback><w:t>kestrel</w:t></mc:Fallback></mc:AlternateContent></w:r></w:p>',
    [
      {
        name: 'word/comments.xml',
        text: wordPart(
          'w:comments',
          `<w:comment w:id="0" w:author="Ann">${paragraph('Ask the walrus')}</w:comment>`,
        ),
        compress: true,
      },
    ],
  );
}

/**
 * A zip bomb dressed up as a Word file (DOCX): a small body, "marigold", whose part claims to
 * inflate to nearly 4 GB.
 * @returns {Buffer}
 */
export function wordFileDeclaringHugeSize() {
  return zipOf([
    wordContentTypes,
    wordRelationships,
    {
      name: 'word/document.xml',
      text: wordPart('w:document', `<w:body>${paragraph('marigold')}</w:body>`),
      compress: true,
      declaredSize: 0xfffffff0,
    },
  ]);
}

/**
 * A Word file (DOCX) holding `count` entries in all: a body, "marigold", and tiny empty pictures.
 * @param {number} count
 * @returns {Buffer}
 */
export function wordFileWithManyEntries(count) {
  const pictures = Array.from({ length: count - 3 }, (_, index) => ({
    name: `word/media/image${String(index + 1)}.png`,
    text: '',
  }));
  return zipOf([
    wordContentTypes,
    {
      name: 'word/document.xml',
      text: wordPart('w:document', `<w:body>${paragraph('marigold')}</w:body>`),
      compress: true,
    },
    wordRelationships,
    ...pictures,
  ]);
}

/**
 * The parts list of an Office file whose main part is `mainPart`, of type `mainType`, uncompressed
 * and first, as Office writes it. Its `.main+xml` type is how a file's first bytes tell its kind.
 * @param {string} mainPart such as `/xl/workbook.xml`
 * @param {string} mainType such as `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`
 * @returns {ZipEntry}
 */
function officeContentTypes(mainPart, mainType) {
  return {
    name: '[Content_Types].xml',
    text:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      `<Override PartName="${mainPart}" ContentType="${mainType}.main+xml"/>` +
      '</Types>',
  };
}

/**
 * The package relationships, pointing at the main part.
 * @param {string} target such as `xl/workbook.xml`
 * @returns {ZipEntry}
 */
function officeRelationships(target) {
  return {
    name: '_rels/.rels',
    text:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${target}"/>` +
      '</Relationships>',
    compress: true,
  };
}

const sheetNamespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

/**
 * A worksheet part of the rows, each row a list of cells' inner XML with their attributes.
 * @param {number} number
 * @param {readonly (readonly string[])[]} rows
 * @returns {ZipEntry}
 */
function worksheet(number, rows) {
  const rowsXml = rows
    .map((cells, index) => `<row r="${String(index + 1)}">${cells.join('')}</row>`)
    .join('');
  return {
    name: `xl/worksheets/sheet${String(number)}.xml`,
    text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${sheetNamespace}"><sheetData>${rowsXml}</sheetData></worksheet>`,
    compress: number === 1,
  };
}

/**
 * An Excel file (XLSX) with a marker in each place its text is read from: "tamarind" as a shared
 * string and the number 4815162342 in a cell of its first sheet, "pomegranate" as a shared string
 * and "cinnabar" as an inline string on a hidden second sheet. A cell's formula says "walrus" and a
 * comment says "albatross", neither of them its text. A date stays its serial number, 45292.
 * @returns {Buffer}
 */
export function sheetFile() {
  return zipOf([
    officeContentTypes(
      '/xl/workbook.xml',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ),
    officeRelationships('xl/workbook.xml'),
    {
      name: 'xl/workbook.xml',
      text:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${sheetNamespace}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
        '<sheet name="Orders" sheetId="1" r:id="rId1"/>' +
        '<sheet name="Archive" sheetId="2" state="hidden" r:id="rId2"/>' +
        '</sheets></workbook>',
      compress: true,
    },
    {
      name: 'xl/sharedStrings.xml',
      text:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="${sheetNamespace}" count="3" uniqueCount="3">` +
        '<si><t>Order of tamarind paste</t></si>' +
        '<si><r><t>Pome</t></r><r><rPr><b/></rPr><t>granate</t></r><rPh sb="0" eb="1"><t>walrus</t></rPh></si>' +
        '<si><t>Total</t></si>' +
        '</sst>',
      compress: true,
    },
    worksheet(1, [
      [
        '<c r="A1" t="s"><v>0</v></c>',
        '<c r="B1"><v>4815162342</v></c>',
        '<c r="C1" s="1"><v>45292</v></c>',
      ],
      ['<c r="A2" t="s"><v>2</v></c>', '<c r="B2"><f>SUM(B1:B1)*walrus</f><v>4815162342</v></c>'],
    ]),
    worksheet(2, [
      ['<c r="A1" t="s"><v>1</v></c>', '<c r="B1" t="inlineStr"><is><t>cinnabar</t></is></c>'],
    ]),
    {
      name: 'xl/comments1.xml',
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><comments xmlns="${sheetNamespace}"><commentList><comment ref="A1" authorId="0"><text><t>Ask the albatross</t></text></comment></commentList></comments>`,
    },
  ]);
}

const drawingNamespaces =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

/**
 * A PowerPoint part whose root `root` holds one shape of the paragraphs.
 * @param {string} root such as `p:sld`
 * @param {readonly string[]} paragraphs
 */
function slidePart(root, paragraphs) {
  const body = paragraphs
    .map((text) => `<a:p><a:r><a:rPr lang="en-GB"/><a:t>${text}</a:t></a:r></a:p>`)
    .join('');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><${root} ${drawingNamespaces}><p:cSld><p:spTree>` +
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Picture" descr="pelican"/></p:nvSpPr><p:txBody>${body}</p:txBody></p:sp>` +
    `</p:spTree></p:cSld></${root}>`
  );
}

/**
 * A PowerPoint file (PPTX) with "heron" on its first slide, "lantern" on its second, and
 * "marmalade" in the first slide's speaker notes. An image description says "pelican" and a
 * comment "albatross", neither of them its text.
 * @returns {Buffer}
 */
export function slidesFile() {
  return zipOf([
    officeContentTypes(
      '/ppt/presentation.xml',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ),
    officeRelationships('ppt/presentation.xml'),
    {
      name: 'ppt/presentation.xml',
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation ${drawingNamespaces}/>`,
    },
    {
      name: 'ppt/slides/slide1.xml',
      text: slidePart('p:sld', ['Quarterly heron count']),
      compress: true,
    },
    { name: 'ppt/slides/slide2.xml', text: slidePart('p:sld', ['Follow the lantern']) },
    {
      name: 'ppt/notesSlides/notesSlide1.xml',
      text: slidePart('p:notes', ['Mention the marmalade']),
      compress: true,
    },
    {
      name: 'ppt/comments/comment1.xml',
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:cmLst ${drawingNamespaces}><p:cm authorId="0"><p:text>Ask the albatross</p:text></p:cm></p:cmLst>`,
    },
  ]);
}

/**
 * An OpenDocument file of `body`, the inner XML of `office:body`: its `mimetype` first and
 * uncompressed, as the format asks, which is how a file's first bytes tell its kind.
 * @param {string} mimeType
 * @param {string} body
 * @returns {Buffer}
 */
function openDocumentOf(mimeType, body) {
  const namespaces = [
    'office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"',
    'text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"',
    'table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"',
    'draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"',
    'presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0"',
    'dc="http://purl.org/dc/elements/1.1/"',
    'svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"',
  ]
    .map((namespace) => `xmlns:${namespace}`)
    .join(' ');
  return zipOf([
    { name: 'mimetype', text: mimeType },
    {
      name: 'content.xml',
      text: `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${namespaces} office:version="1.3"><office:body>${body}</office:body></office:document-content>`,
      compress: true,
    },
    {
      name: 'META-INF/manifest.xml',
      text: '<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"/>',
      compress: true,
    },
  ]);
}

/** A comment by Ann saying "albatross", which is not the file's text. */
const openDocumentComment =
  '<office:annotation><dc:creator>Ann</dc:creator><text:p>Ask the albatross</text:p></office:annotation>';

/**
 * An OpenDocument text (ODT) saying "Letter about the" and "bergamot", with a tracked deletion of
 * "turnip", a comment and an image description saying "pelican", none of them its text.
 * @returns {Buffer}
 */
export function openTextFile() {
  return openDocumentOf(
    'application/vnd.oasis.opendocument.text',
    '<office:text><text:tracked-changes><text:changed-region text:id="c1"><text:deletion>' +
      '<text:p>turnip</text:p></text:deletion></text:changed-region></text:tracked-changes>' +
      '<text:h text:outline-level="1">Letter about the</text:h>' +
      `<text:p>Smell of<text:s/><text:span>bergamot</text:span>${openDocumentComment}</text:p>` +
      '<text:p><draw:frame><draw:image><svg:desc>pelican</svg:desc></draw:image></draw:frame></text:p>' +
      '</office:text>',
  );
}

/**
 * An OpenDocument spreadsheet (ODS) whose cells hold "Ledger", "cardamom" and the number 271828.
 * @returns {Buffer}
 */
export function openSheetFile() {
  return openDocumentOf(
    'application/vnd.oasis.opendocument.spreadsheet',
    '<office:spreadsheet><table:table table:name="Ledger"><table:table-row>' +
      '<table:table-cell office:value-type="string"><text:p>cardamom</text:p></table:table-cell>' +
      '<table:table-cell office:value-type="float" office:value="271828"><text:p>271828</text:p></table:table-cell>' +
      '</table:table-row></table:table></office:spreadsheet>',
  );
}

/**
 * An OpenDocument presentation (ODP) with "galleon" on a slide and "pistachio" in its notes.
 * @returns {Buffer}
 */
export function openSlidesFile() {
  return openDocumentOf(
    'application/vnd.oasis.opendocument.presentation',
    '<office:presentation><draw:page draw:name="One"><draw:frame><draw:text-box>' +
      '<text:p>The galleon sails</text:p></draw:text-box></draw:frame>' +
      '<presentation:notes><draw:frame><draw:text-box><text:p>Bring pistachio</text:p>' +
      '</draw:text-box></draw:frame></presentation:notes></draw:page></office:presentation>',
  );
}

/**
 * A zip bomb dressed up as an Excel file (XLSX): a sheet saying "tamarind" whose part claims to
 * inflate to nearly 4 GB.
 * @returns {Buffer}
 */
export function sheetFileDeclaringHugeSize() {
  return zipOf([
    officeContentTypes(
      '/xl/workbook.xml',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ),
    officeRelationships('xl/workbook.xml'),
    {
      ...worksheet(1, [['<c r="A1" t="inlineStr"><is><t>tamarind</t></is></c>']]),
      declaredSize: 0xfffffff0,
    },
  ]);
}

/**
 * An OpenDocument text (ODT) holding `count` entries in all: a body, "bergamot", and tiny empty
 * pictures.
 * @param {number} count
 * @returns {Buffer}
 */
export function openTextFileWithManyEntries(count) {
  return zipOf([
    { name: 'mimetype', text: 'application/vnd.oasis.opendocument.text' },
    {
      name: 'content.xml',
      text: '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:p>bergamot</text:p></office:text></office:body></office:document-content>',
      compress: true,
    },
    ...Array.from({ length: count - 2 }, (_, index) => ({
      name: `Pictures/image${String(index + 1)}.png`,
      text: '',
    })),
  ]);
}
