// A plain tar writer (POSIX ustar, with a pax header for a path or size ustar can't hold), as a
// backup is written (ADR 0135): entries stream in one after the other, never squeezed.

/** One entry of a tar: a file with its bytes, or a folder. */
export type TarEntry =
  | {
      kind: 'file';
      /** Its path inside the tar, `/`-separated. */
      path: string;
      /** How many bytes `body` gives; a body giving another number fails the tar. */
      size: number;
      body: AsyncIterable<Buffer>;
      mode?: number;
      modifiedAt: Date;
    }
  | { kind: 'folder'; path: string; mode?: number; modifiedAt: Date };

const block = 512;
const zeros = Buffer.alloc(block);

/** Thrown when an entry's body gives more or fewer bytes than its size said. */
class TarSizeError extends Error {
  constructor(path: string, size: number, given: number) {
    super(`${path} was to hold ${String(size)} bytes but gave ${String(given)}.`);
    this.name = 'TarSizeError';
  }
}

/** `value` in octal, `width - 1` digits and a NUL, or undefined when it doesn't fit. */
function octal(value: number, width: number): string | undefined {
  const digits = value.toString(8);
  return digits.length > width - 1 ? undefined : `${digits.padStart(width - 1, '0')}\0`;
}

/** `path` split into ustar's prefix (155 bytes) and name (100 bytes), or undefined when it can't be. */
function ustarName(path: string): { prefix: string; name: string } | undefined {
  if (Buffer.byteLength(path) <= 100) return { prefix: '', name: path };
  for (let at = path.indexOf('/'); at !== -1; at = path.indexOf('/', at + 1)) {
    const prefix = path.slice(0, at);
    const name = path.slice(at + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(name) <= 100 && name !== '') {
      return { prefix, name };
    }
  }
  return undefined;
}

/** One 512-byte header. */
function header(fields: {
  name: string;
  prefix: string;
  mode: number;
  size: number;
  mtime: number;
  type: string;
}): Buffer {
  const bytes = Buffer.alloc(block);
  const put = (text: string, at: number, width: number) => {
    bytes.write(text, at, width, 'utf8');
  };
  put(fields.name, 0, 100);
  put(octal(fields.mode, 8) ?? '0000644\0', 100, 8);
  put(octal(0, 8) ?? '', 108, 8);
  put(octal(0, 8) ?? '', 116, 8);
  put(octal(fields.size, 12) ?? '00000000000\0', 124, 12);
  put(octal(fields.mtime, 12) ?? '00000000000\0', 136, 12);
  put('        ', 148, 8);
  put(fields.type, 156, 1);
  put('ustar\0', 257, 6);
  put('00', 263, 2);
  put(fields.prefix, 345, 155);
  let sum = 0;
  for (const byte of bytes) sum += byte;
  put(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8);
  return bytes;
}

/** A pax record, `<length> key=value\n`, whose length counts itself. */
function paxRecord(key: string, value: string): string {
  const rest = ` ${key}=${value}\n`;
  let length = Buffer.byteLength(rest);
  while (String(length).length + Buffer.byteLength(rest) !== length) {
    length = String(length).length + Buffer.byteLength(rest);
  }
  return `${String(length)}${rest}`;
}

const padding = (size: number) => zeros.subarray(0, (block - (size % block)) % block);

/** The header blocks of `entry`: a pax header first when ustar alone can't hold it. */
function headersOf(entry: TarEntry): Buffer[] {
  const path = entry.kind === 'folder' ? `${entry.path}/` : entry.path;
  const size = entry.kind === 'file' ? entry.size : 0;
  const mtime = Math.floor(entry.modifiedAt.getTime() / 1000);
  const mode = entry.mode ?? (entry.kind === 'folder' ? 0o755 : 0o644);
  const type = entry.kind === 'folder' ? '5' : '0';
  const split = ustarName(path);
  const records = [
    ...(split ? [] : [paxRecord('path', path)]),
    ...(octal(size, 12) === undefined ? [paxRecord('size', String(size))] : []),
  ].join('');
  const plain = split ?? { prefix: '', name: path.slice(0, 100) };
  const own = header({ ...plain, mode, size: octal(size, 12) ? size : 0, mtime, type });
  if (records === '') return [own];
  const pax = Buffer.from(records);
  const paxName = `PaxHeaders/${plain.name}`.slice(0, 100);
  return [
    header({ name: paxName, prefix: '', mode: 0o644, size: pax.length, mtime, type: 'x' }),
    pax,
    padding(pax.length),
    own,
  ];
}

/** The bytes of a tar holding `entries`, in their order, ending with the two zero blocks. */
export async function* tarBytes(entries: AsyncIterable<TarEntry>): AsyncGenerator<Buffer> {
  for await (const entry of entries) {
    yield* headersOf(entry);
    if (entry.kind === 'folder') continue;
    let given = 0;
    for await (const chunk of entry.body) {
      given += chunk.length;
      if (given > entry.size) throw new TarSizeError(entry.path, entry.size, given);
      yield chunk;
    }
    if (given !== entry.size) throw new TarSizeError(entry.path, entry.size, given);
    yield padding(entry.size);
  }
  yield zeros;
  yield zeros;
}
