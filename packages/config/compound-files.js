// Sample Compound Files (the box old Office files and Windows installers come in), built in code:
// a bare container naming its streams, and an old Word DOC holding real text.
import { Buffer } from 'node:buffer';

/** The class id a Windows Installer package carries on its root entry. */
export const installerClassId = '000c1084-0000-0000-c000-000000000046';

const sectorSize = 512;
/** Streams smaller than this live in the container's small-stream area, which these files lack. */
const smallStreamLimit = 4096;
const endOfChain = 0xfffffffe;
const noStream = 0xffffffff;
/** The sector the directory lies in: two sectors of the table of sector chains, then padding. */
const directorySector = 130;

/**
 * A class id (`00020906-0000-0000-c000-000000000046`) in the mixed-endian order it is stored in.
 * @param {string} classId
 */
function classIdBytes(classId) {
  const bytes = Buffer.from(classId.replaceAll('-', ''), 'hex');
  bytes.subarray(0, 4).reverse();
  bytes.subarray(4, 6).reverse();
  bytes.subarray(6, 8).reverse();
  return bytes;
}

/**
 * One 128-byte directory entry: the root (type 5) or a stream (type 2) starting at `start`.
 * @param {{ name: string, type: 2 | 5, rightSibling: number, child: number, classId?: string,
 *   start?: number, size?: number }} entry
 */
function entry({ name, type, rightSibling, child, classId, start = endOfChain, size = 0 }) {
  const bytes = Buffer.alloc(128);
  bytes.write(name, 0, 'utf16le');
  bytes.writeUInt16LE((name.length + 1) * 2, 64);
  bytes[66] = type;
  bytes[67] = 1;
  bytes.writeUInt32LE(noStream, 68);
  bytes.writeUInt32LE(rightSibling, 72);
  bytes.writeUInt32LE(child, 76);
  if (classId) classIdBytes(classId).copy(bytes, 80);
  bytes.writeUInt32LE(start, 116);
  bytes.writeUInt32LE(size, 120);
  return bytes;
}

/**
 * A Compound File container holding up to 3 streams, each a name (an empty stream) or a name with
 * its bytes (at least 4 KB, so it lies in ordinary sectors), its root entry carrying `classId` (none
 * by default). Its directory lies past the first 64 KB, the way it often does in a real file.
 * @param {{ streams: (string | { name: string, data: Buffer })[], classId?: string }} options
 * @returns {Buffer}
 */
export function compoundFile({ streams, classId }) {
  const named = streams
    .slice(0, 3)
    .map((stream) =>
      typeof stream === 'string' ? { name: stream, data: Buffer.alloc(0) } : stream,
    );
  const header = Buffer.alloc(sectorSize, 0xff);
  header.fill(0, 0, 76);
  Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(header, 0);
  header.writeUInt16LE(0x3e, 24);
  header.writeUInt16LE(3, 26);
  header.writeUInt16LE(0xfffe, 28);
  header.writeUInt16LE(9, 30);
  header.writeUInt16LE(6, 32);
  header.writeUInt32LE(2, 44);
  header.writeUInt32LE(directorySector, 48);
  header.writeUInt32LE(smallStreamLimit, 56);
  header.writeUInt32LE(endOfChain, 60);
  header.writeUInt32LE(endOfChain, 68);
  header.writeUInt32LE(0, 76);
  header.writeUInt32LE(1, 80);

  const fat = Buffer.alloc(2 * sectorSize, 0xff);
  fat.writeUInt32LE(0xfffffffd, 0);
  fat.writeUInt32LE(0xfffffffd, 4);
  fat.writeUInt32LE(endOfChain, directorySector * 4);

  // Each stream's bytes follow the directory, sector after sector, chained in the table.
  let nextSector = directorySector + 1;
  /** @type {Buffer[]} */
  const contents = [];
  const directory = Buffer.alloc(sectorSize, 0);
  entry({
    name: 'Root Entry',
    type: 5,
    rightSibling: noStream,
    child: named.length > 0 ? 1 : noStream,
    classId,
  }).copy(directory, 0);
  named.forEach(({ name, data }, index) => {
    if (data.length > 0 && data.length < smallStreamLimit) {
      throw new Error(`Stream ${name} needs at least ${String(smallStreamLimit)} bytes.`);
    }
    const sectors = Math.ceil(data.length / sectorSize);
    if (nextSector + sectors > fat.length / 4) throw new Error(`Stream ${name} is too large.`);
    const start = sectors > 0 ? nextSector : endOfChain;
    for (let sector = 0; sector < sectors; sector++) {
      const last = sector === sectors - 1;
      fat.writeUInt32LE(last ? endOfChain : nextSector + sector + 1, (nextSector + sector) * 4);
    }
    nextSector += sectors;
    contents.push(data, Buffer.alloc(sectors * sectorSize - data.length));
    const rightSibling = index + 2 <= named.length ? index + 2 : noStream;
    entry({ name, type: 2, rightSibling, child: noStream, start, size: data.length }).copy(
      directory,
      (index + 1) * 128,
    );
  });

  const padding = Buffer.alloc((directorySector - 2) * sectorSize, 0x5a);
  return Buffer.concat([header, fat, padding, directory, ...contents]);
}

/** Where the text of a sample DOC starts in its `WordDocument` stream. */
const docTextAt = 0x800;

/**
 * An old Word DOC (Word 97 and later) whose text is `stories` one after another, as Word keeps it:
 * the body, then the footnotes, then the comments, each a run of paragraphs ended by `\r`. The text
 * is one piece of one-byte characters, found through the piece table in the `1Table` stream.
 * @param {{ body: string, footnotes: string, comments: string }} stories
 * @returns {Buffer}
 */
function wordDoc({ body, footnotes, comments }) {
  const text = Buffer.from(body + footnotes + comments, 'latin1');
  const fib = Buffer.alloc(Math.max(smallStreamLimit, docTextAt + text.length));
  fib.writeUInt16LE(0xa5ec, 0x00);
  fib.writeUInt16LE(0x00c1, 0x02);
  // Its tables are in the `1Table` stream.
  fib.writeUInt16LE(0x0200, 0x0a);
  fib.writeUInt32LE(docTextAt, 0x18);
  fib.writeUInt32LE(docTextAt + text.length, 0x1c);
  fib.writeUInt32LE(body.length, 0x4c);
  fib.writeUInt32LE(footnotes.length, 0x50);
  fib.writeUInt32LE(comments.length, 0x5c);
  text.copy(fib, docTextAt);

  // The piece table: one piece covering every character, its file position doubled and flagged as
  // one-byte characters.
  const pieces = Buffer.alloc(4 + 4 + 8);
  pieces.writeUInt32LE(0, 0);
  pieces.writeUInt32LE(text.length, 4);
  pieces.writeUInt32LE((docTextAt * 2) | 0x40000000, 8 + 2);
  const clx = Buffer.alloc(1 + 4);
  clx[0] = 2;
  clx.writeUInt32LE(pieces.length, 1);
  const table = Buffer.alloc(smallStreamLimit);
  Buffer.concat([clx, pieces]).copy(table, 0);
  fib.writeUInt32LE(0, 0x1a2);
  fib.writeUInt32LE(clx.length + pieces.length, 0x1a6);

  return compoundFile({
    streams: [
      { name: 'WordDocument', data: fib },
      { name: '1Table', data: table },
    ],
  });
}

/**
 * An old Word DOC: a letter to Mr Hollis about a lighthouse, a footnote about an albatross, and a
 * comment about a walrus whose words must not be read.
 * @returns {Buffer}
 */
export function wordDocFile() {
  return wordDoc({
    body: 'Dear Mr Hollis,\rThe lighthouse keeper retires in May.\r',
    footnotes: '\u0002 An albatross nests on the rocks.\r',
    comments: '\u0005 Ask about the walrus.\r',
  });
}

/**
 * A Compound File that names a `WordDocument` stream (so it is stored as a DOC) but holds no Word
 * document in it.
 * @returns {Buffer}
 */
export function brokenWordDocFile() {
  return compoundFile({ streams: ['WordDocument', '1Table'] });
}
