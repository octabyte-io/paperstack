import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  access,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { FileFacts } from './file-facts.js';
import {
  keyParts,
  reasonOf,
  StorageInvalidKeyError,
  StorageNotFoundError,
  type StorageProvider,
  type UploadResult,
} from './storage-provider.js';

const folderMode = 0o700;
const fileMode = 0o600;
const staleTempFileAgeMs = 60 * 60 * 1000;

/**
 * Keeps files in a folder on local disk: root + key, each `/` a subfolder, no extension.
 * Uploads go to a temp file in `<root>/.tmp/` first, then fsync and an atomic rename.
 */
export function createLocalStorage({ root: rootSetting }: { root: string }): StorageProvider {
  const root = resolve(rootSetting);
  const tempFolder = join(root, '.tmp');

  /** The file path for a key, refusing keys that aren't valid or would leave the root. */
  function pathFor(key: string): string {
    const path = resolve(root, ...keyParts(key));
    if (!path.startsWith(root + sep)) throw new StorageInvalidKeyError(key);
    return path;
  }

  async function writeTempFile(
    stream: Readable,
  ): Promise<{ tempFile: string; facts: UploadResult }> {
    await mkdir(tempFolder, { recursive: true, mode: folderMode });
    const tempFile = join(tempFolder, randomUUID());
    try {
      const handle = await open(tempFile, 'wx', fileMode);
      try {
        const facts = new FileFacts();
        for await (const chunk of stream) await handle.write(facts.add(chunk));
        await handle.sync();
        return { tempFile, facts: facts.result() };
      } finally {
        await handle.close();
      }
    } catch (error) {
      await rm(tempFile, { force: true });
      throw error;
    }
  }

  return {
    async upload(key, stream) {
      const path = pathFor(key);
      // Catches stream errors raised while the temp file is being set up (an unheard error would crash
      // the process); reading the stream afterwards still rejects with that error.
      stream.on('error', () => undefined);
      const { tempFile, facts } = await writeTempFile(stream).catch((error: unknown) => {
        stream.destroy();
        throw error;
      });
      try {
        await mkdir(dirname(path), { recursive: true, mode: folderMode });
        await rename(tempFile, path);
      } catch (error) {
        await rm(tempFile, { force: true });
        throw error;
      }
      return facts;
    },

    async download(key, range) {
      const path = pathFor(key);
      const handle = await open(path, 'r').catch((error: unknown) => {
        throw isMissing(error) ? new StorageNotFoundError(key) : error;
      });
      try {
        const stats = await handle.stat();
        // A key whose path is a folder (it holds other keys) is not a stored file.
        if (!stats.isFile()) throw new StorageNotFoundError(key);
        // autoClose closes the handle when the stream ends, fails or is destroyed early.
        return { stream: handle.createReadStream({ ...range, autoClose: true }), size: stats.size };
      } catch (error) {
        await handle.close();
        throw error;
      }
    },

    async has(key) {
      const path = pathFor(key);
      try {
        return (await stat(path)).isFile();
      } catch (error) {
        if (isMissing(error)) return false;
        throw error;
      }
    },

    async delete(key) {
      const path = pathFor(key);
      await unlink(path).catch((error: unknown) => {
        if (!isMissing(error)) throw error;
      });
    },

    async prepare() {
      try {
        await mkdir(tempFolder, { recursive: true, mode: folderMode });
        const probe = join(tempFolder, `probe-${randomUUID()}`);
        await writeFile(probe, '', { mode: fileMode });
        await unlink(probe);
        await removeStaleTempFiles(tempFolder);
      } catch (error) {
        throw new Error(
          `Can't use the storage folder ${root} (the api runs as uid ${String(process.getuid?.())}): ${reasonOf(error)}`,
          { cause: error },
        );
      }
    },

    // A full disk still counts as ready: lists and downloads keep working while space is freed.
    async isReady() {
      try {
        if (!(await stat(root)).isDirectory()) {
          return { ready: false, reason: `The storage folder ${root} is not a folder.` };
        }
        await access(root, constants.R_OK | constants.W_OK | constants.X_OK);
        return { ready: true };
      } catch (error) {
        return { ready: false, reason: `Can't use the storage folder ${root}: ${reasonOf(error)}` };
      }
    },
  };
}

/** Deletes temp files left by uploads that crashed over an hour ago; newer ones may still be in flight. */
async function removeStaleTempFiles(tempFolder: string): Promise<void> {
  const cutoff = Date.now() - staleTempFileAgeMs;
  for (const name of await readdir(tempFolder)) {
    const path = join(tempFolder, name);
    const stats = await stat(path).catch(() => undefined);
    if (stats && stats.mtimeMs < cutoff) await rm(path, { recursive: true, force: true });
  }
}

/** Whether a file system error means "no stored file there" (a folder holding other keys counts too). */
function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR';
}
