// Reading a downloaded ZIP back, the way a person's computer opens it.
import { buffer } from 'node:stream/consumers';
import yauzl from 'yauzl';

/** Opens the ZIP `zip` (lazily, entry by entry, refusing unsafe names). */
const openZip = (zip: Buffer) =>
  new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.fromBuffer(zip, { lazyEntries: true, strictFileNames: true }, (error, file) => {
      if (error) reject(error);
      else resolve(file);
    });
  });

/** The bytes of `entry` in `file`. */
const bytesOf = (file: yauzl.ZipFile, entry: yauzl.Entry) =>
  new Promise<Buffer>((resolve, reject) => {
    file.openReadStream(entry, (error, stream) => {
      if (error) reject(error);
      else buffer(stream).then(resolve, reject);
    });
  });

/** Every path in the ZIP `zip` with its bytes (empty for a folder), in the ZIP's own order. */
export async function unzip(zip: Buffer): Promise<Map<string, Buffer>> {
  const file = await openZip(zip);
  const entries = new Map<string, Buffer>();
  for (;;) {
    const entry = await new Promise<yauzl.Entry | undefined>((resolve, reject) => {
      file.once('entry', resolve);
      file.once('end', () => {
        resolve(undefined);
      });
      file.once('error', reject);
      file.readEntry();
    });
    file.removeAllListeners();
    if (!entry) return entries;
    entries.set(entry.fileName, await bytesOf(file, entry));
  }
}
