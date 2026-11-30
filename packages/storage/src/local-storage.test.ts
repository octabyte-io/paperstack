import {
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { once } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createLocalStorage } from './local-storage.js';
import { describeStorageContract } from './testing/storage-contract.js';

const folders: string[] = [];

/** A fresh temp folder, removed after the file's tests. */
async function tempFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'paperstack-storage-'));
  folders.push(folder);
  return folder;
}

afterAll(async () => {
  await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
});

async function tempFiles(root: string): Promise<string[]> {
  return readdir(join(root, '.tmp')).catch(() => []);
}

describeStorageContract('local disk', {
  async make() {
    const root = join(await tempFolder(), 'files');
    return { provider: createLocalStorage({ root }), leftovers: () => tempFiles(root) };
  },
  makeBroken: async () => createLocalStorage({ root: await rootInsideAFile() }),
});

/** A root that can never be a folder: its parent is a file. */
async function rootInsideAFile(): Promise<string> {
  const notAFolder = join(await tempFolder(), 'a-file');
  await writeFile(notAFolder, '');
  return join(notAFolder, 'files');
}

async function preparedStorage() {
  const root = join(await tempFolder(), 'files');
  const storage = createLocalStorage({ root });
  await storage.prepare();
  return { root, storage };
}

const modeOf = async (path: string) => (await stat(path)).mode & 0o777;

describe('local disk storage', () => {
  it('keeps a file at root + key with folders 0700 and files 0600', async () => {
    const { root, storage } = await preparedStorage();

    await storage.upload('org-1/doc-1/v-1', Readable.from([Buffer.from('hello')]));

    expect(await readFile(join(root, 'org-1', 'doc-1', 'v-1'), 'utf8')).toBe('hello');
    expect(await modeOf(root)).toBe(0o700);
    expect(await modeOf(join(root, 'org-1'))).toBe(0o700);
    expect(await modeOf(join(root, 'org-1', 'doc-1'))).toBe(0o700);
    expect(await modeOf(join(root, 'org-1', 'doc-1', 'v-1'))).toBe(0o600);
  });

  it('writes an upload to a 0600 temp file in .tmp/ until it is complete', async () => {
    const { root, storage } = await preparedStorage();
    const incoming = new PassThrough();
    const upload = storage.upload('org-1/doc-1', incoming);
    incoming.write('first half ');
    await vi.waitFor(async () => {
      expect(await readdir(join(root, '.tmp'))).toHaveLength(1);
    });

    const [tempFile = ''] = await readdir(join(root, '.tmp'));
    expect(await modeOf(join(root, '.tmp', tempFile))).toBe(0o600);
    expect(await readdir(root)).toEqual(['.tmp']);

    incoming.end('second half');
    await upload;
    expect(await readdir(join(root, '.tmp'))).toEqual([]);
    expect(await readFile(join(root, 'org-1', 'doc-1'), 'utf8')).toBe('first half second half');
  });

  it('removes temp files older than an hour on prepare and keeps newer ones', async () => {
    const { root, storage } = await preparedStorage();
    const old = join(root, '.tmp', 'left-by-a-crash');
    const recent = join(root, '.tmp', 'upload-in-flight');
    await writeFile(old, 'old');
    await writeFile(recent, 'recent');
    const overAnHourAgo = new Date(Date.now() - 61 * 60 * 1000);
    await utimes(old, overAnHourAgo, overAnHourAgo);
    const underAnHourAgo = new Date(Date.now() - 59 * 60 * 1000);
    await utimes(recent, underAnHourAgo, underAnHourAgo);

    await storage.prepare();

    expect(await readdir(join(root, '.tmp'))).toEqual(['upload-in-flight']);
  });

  it('creates a missing root folder on prepare', async () => {
    const root = join(await tempFolder(), 'not', 'there', 'yet');
    const storage = createLocalStorage({ root });

    await storage.prepare();

    expect(await modeOf(root)).toBe(0o700);
    expect(await storage.isReady()).toEqual({ ready: true });
  });

  it('names the folder and the process uid when prepare fails', async () => {
    const root = await rootInsideAFile();

    const failure = createLocalStorage({ root }).prepare();

    await expect(failure).rejects.toThrow(root);
    await expect(failure).rejects.toThrow(`uid ${String(process.getuid?.())}`);
  });

  it('is not ready once the root folder is gone, naming the folder', async () => {
    const { root, storage } = await preparedStorage();

    await rm(root, { recursive: true });

    expect(await storage.isReady()).toEqual({
      ready: false,
      reason: expect.stringContaining(root) as string,
    });
  });

  it('accepts a relative root, resolved against the working folder', async () => {
    const folder = await tempFolder();
    const storage = createLocalStorage({ root: relative(process.cwd(), join(folder, 'files')) });
    await storage.prepare();

    await storage.upload('doc', Readable.from([Buffer.from('relative')]));

    expect(await readFile(join(folder, 'files', 'doc'), 'utf8')).toBe('relative');
  });
  it('closes the file when a ranged read is stopped early, ends or fails', async () => {
    const { root, storage } = await preparedStorage();
    await storage.upload('big', Readable.from([Buffer.alloc(1024 * 1024, 1)]));
    const path = join(root, 'big');

    const stopped = await storage.download('big', { start: 10, end: 1024 * 1024 - 1 });
    stopped.stream.once('data', () => stopped.stream.destroy());
    await once(stopped.stream, 'close');
    await vi.waitFor(async () => {
      expect(await openCount(path)).toBe(0);
    });

    const read = await storage.download('big', { start: 0, end: 9 });
    for await (const chunk of read.stream) expect(chunk).toHaveLength(10);
    await vi.waitFor(async () => {
      expect(await openCount(path)).toBe(0);
    });

    const failed = await storage.download('big');
    const closed = new Promise((resolve) => failed.stream.once('close', resolve));
    failed.stream.on('error', () => undefined);
    failed.stream.destroy(new Error('the reader went away'));
    await closed;
    await vi.waitFor(async () => {
      expect(await openCount(path)).toBe(0);
    });
  });
});

/** How many of this process's open files are `path` (Linux: /proc/self/fd). */
async function openCount(path: string): Promise<number> {
  const fds = await readdir('/proc/self/fd');
  const targets = await Promise.all(
    fds.map((fd) => readlink(join('/proc/self/fd', fd)).catch(() => '')),
  );
  return targets.filter((target) => target === path).length;
}
