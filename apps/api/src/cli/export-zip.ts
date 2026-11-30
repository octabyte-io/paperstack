import { link, open, rename, rm, stat, unlink } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { Readable, Writable } from 'node:stream';
import yauzl from 'yauzl';
import { expectWritable } from '../backups/backup-folders.js';
import { type LeftOutRow, readLeftOutCsv } from '../exports/archive/left-out-csv.js';
import { loadBackupsFolder } from '../settings/settings.js';
import { type CommandCall, ErrorLineFailure } from './command.js';

// Where `paperstack export` puts the ZIP it downloads (ADR 0150), and what it reads back from it:
// the rows of `left out.csv` naming files that went missing, were damaged or were deleted while
// the export ran (ADR 0151's warning exit code).

/**
 * Where the ZIP goes: the backups folder under its own name (numbered, never replacing a ZIP
 * already there), the file `--output` names (replaced when there), or standard output.
 */
export type ZipTarget =
  | { kind: 'backups'; folder: string }
  | { kind: 'file'; file: string }
  | { kind: 'stdout'; out: Writable };

/** A usage mistake with `--output`, exit 2. */
const wrongOutput = (detail: string) => new ErrorLineFailure('wrong_usage', detail, 2);

/** What a missing path's error says, as opposed to any other. */
const isMissing = (error: unknown) =>
  (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';

/**
 * Where `call` sends the ZIP, checked before any export is started: a usage mistake with
 * `--output` is thrown as `wrong_usage` (exit 2), a folder the api can't write as
 * `folder_not_writable`.
 */
export async function targetOf(call: CommandCall): Promise<ZipTarget> {
  const output = call.flags.has('output') ? (call.values.get('output') ?? '') : undefined;
  if (output === '-') {
    if (call.json) {
      throw wrongOutput("--output - and --json can't go together: standard output holds the ZIP.");
    }
    return { kind: 'stdout', out: call.terminal.outBytes() };
  }
  if (output === undefined) {
    const folder = loadBackupsFolder(call.env);
    await expectWritable('backups folder', folder, 'run the export again');
    return { kind: 'backups', folder };
  }
  const file = resolve(output);
  const isFolder = await stat(file).then(
    (found) => found.isDirectory(),
    () => false,
  );
  if (isFolder || output.endsWith('/')) {
    throw wrongOutput(`--output ${file} is a folder: name the file to save the ZIP as.`);
  }
  const folder = dirname(file);
  const folderThere = await stat(folder).then(
    (found) => found.isDirectory(),
    (error: unknown) => (isMissing(error) ? false : true),
  );
  if (!folderThere) throw wrongOutput(`--output's folder ${folder} doesn't exist.`);
  await expectWritable(`folder of --output`, folder, 'run the export again');
  return { kind: 'file', file };
}

/** The ZIP's bytes coming into `into`, as the caller downloads them. */
export type ZipDownload = (into: Writable) => Promise<void>;

/** A ZIP saved: where (its full path, or its name on standard output) and what vanished from it. */
export interface SavedZip {
  where: string;
  /**
   * The rows of `left out.csv` for files missing, damaged or deleted while the export ran;
   * `undefined` when it couldn't be read back.
   */
  vanished: LeftOutRow[] | undefined;
}

/** `name` numbered `n`, ` (n)` before its extension, as the archive numbers names that clash. */
const numbered = (name: string, n: number) => {
  if (n === 1) return name;
  const extension = extname(name);
  return `${name.slice(0, name.length - extension.length)} (${String(n)})${extension}`;
};

/** Whether `error` says the file is there already. */
const isThere = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code === 'EEXIST';

/**
 * Opens a new `.partial` for `file`, readable by its owner only: `<file>.partial`, or, when
 * `numbering`, the first numbered one not there (another export of the same name may be writing
 * it). Without `numbering`, one left there by a run that was killed is stale and replaced.
 */
async function openPartial(file: string, numbering: boolean) {
  if (!numbering) await rm(`${file}.partial`, { force: true });
  for (let n = 1; ; n += 1) {
    const partial = `${numbered(file, n)}.partial`;
    try {
      return { partial, handle: await open(partial, 'wx', 0o600) };
    } catch (error) {
      if (!numbering || !isThere(error)) throw error;
    }
  }
}

/**
 * Gives the complete `partial` its name `file`, or, when `numbering`, the first numbered name not
 * there: linked, so a ZIP of that name is never replaced, even one saved meanwhile.
 */
async function nameSaved(partial: string, file: string, numbering: boolean): Promise<string> {
  if (!numbering) {
    await rename(partial, file);
    return file;
  }
  for (let n = 1; ; n += 1) {
    const named = numbered(file, n);
    try {
      await link(partial, named);
      await unlink(partial);
      return named;
    } catch (error) {
      if (!isThere(error)) throw error;
    }
  }
}

/** The ZIP saved as a file: `.partial` until complete, mode 0600, removed when anything goes wrong. */
async function saveAsFile(file: string, numbering: boolean, download: ZipDownload) {
  const { partial, handle } = await openPartial(file, numbering);
  try {
    await download(handle.createWriteStream());
    return await nameSaved(partial, file, numbering);
  } catch (error) {
    await handle.close().catch(() => undefined);
    await rm(partial, { force: true });
    throw error;
  }
}

/**
 * How much of the end of a ZIP streamed to standard output is kept to read `left out.csv` back:
 * it, the read-me and the central directory come last.
 */
const keptTail = 64 * 1024 * 1024;

/** The last bytes of a stream, up to `most` (whole chunks, so a little more). */
class Tail {
  private readonly chunks: Buffer[] = [];
  private kept = 0;
  size = 0;

  constructor(private readonly most: number) {}

  keep(chunk: Buffer): void {
    this.chunks.push(chunk);
    this.kept += chunk.length;
    this.size += chunk.length;
    for (let first = this.chunks[0]; first && this.kept - first.length >= this.most;) {
      this.chunks.shift();
      this.kept -= first.length;
      first = this.chunks[0];
    }
  }

  /**
   * The bytes from `start` to `end` (not included), or `undefined` when they weren't kept; read
   * once the stream has ended.
   */
  range(start: number, end: number): Buffer | undefined {
    const from = this.size - this.kept;
    if (start < from || end > this.size) return undefined;
    if (this.chunks.length > 1)
      this.chunks.splice(0, this.chunks.length, Buffer.concat(this.chunks));
    return this.chunks[0]?.subarray(start - from, end - from) ?? Buffer.alloc(0);
  }
}

/** Reads a ZIP's kept tail, as yauzl reads a file; bytes before it fail to read. */
class TailReader extends yauzl.RandomAccessReader {
  constructor(private readonly tail: Tail) {
    super();
  }

  override _readStreamForRange(start: number, end: number): Readable {
    const bytes = this.tail.range(start, end);
    if (bytes !== undefined) return Readable.from([bytes], { objectMode: false });
    return new Readable({
      read() {
        this.destroy(new Error('That part of the ZIP was not kept.'));
      },
    });
  }
}

/** The rows of `left out.csv` in `zip` for files that vanished while the export ran. */
async function vanishedIn(opening: Promise<yauzl.ZipFile>): Promise<LeftOutRow[] | undefined> {
  try {
    const zip = await opening;
    try {
      for await (const entry of zip.eachEntry()) {
        if (!/^[^/]+\/left out\.csv$/u.test(entry.fileName)) continue;
        const stream = await zip.openReadStreamPromise(entry);
        const text = Buffer.concat((await stream.toArray()) as Buffer[]).toString('utf8');
        return readLeftOutCsv(text).filter(({ reason }) => reason !== 'view_only');
      }
      return undefined;
    } finally {
      zip.close();
    }
  } catch {
    return undefined;
  }
}

/**
 * Saves the ZIP named `name` that `download` brings to `target`, and, when `leftOut` (the export
 * left something out), reads back which files vanished from it while the export ran.
 */
export async function saveZip(
  target: ZipTarget,
  name: string,
  download: ZipDownload,
  leftOut: boolean,
): Promise<SavedZip> {
  if (target.kind !== 'stdout') {
    const numbering = target.kind === 'backups';
    const file = target.kind === 'backups' ? resolve(target.folder, name) : target.file;
    const where = await saveAsFile(file, numbering, download);
    const vanished = leftOut
      ? await vanishedIn(yauzl.openPromise(where, { autoClose: false }))
      : [];
    return { where, vanished };
  }
  const tail = new Tail(keptTail);
  const { out } = target;
  // Standard output belongs to the process, so it is left open.
  const tee = new Writable({
    write: (chunk: Buffer, _encoding, done) => {
      tail.keep(chunk);
      if (out.write(chunk)) done();
      else out.once('drain', done);
    },
  });
  await download(tee);
  const vanished = leftOut
    ? await vanishedIn(
        yauzl.fromRandomAccessReaderPromise(new TailReader(tail), tail.size, { autoClose: false }),
      )
    : [];
  return { where: name, vanished };
}
