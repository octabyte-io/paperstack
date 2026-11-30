// The shared storage contract: every provider runs this suite with its own factory.
import { createHash, randomBytes } from 'node:crypto';
import { PassThrough, Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  StorageInvalidKeyError,
  StorageNotFoundError,
  type StorageProvider,
} from '../storage-provider.js';

/** A fresh, empty provider plus a way to see what it left besides stored files. */
interface ContractSubject {
  provider: StorageProvider;
  /** Anything the provider keeps besides stored files (temp files, unfinished uploads). */
  leftovers(): Promise<string[]>;
}

export interface ContractFactories {
  /** Makes a provider on fresh, empty, usable storage. `prepare()` has not run yet. */
  make(): Promise<ContractSubject>;
  /** Makes a provider on storage that can't be used (for example a folder that can't exist). */
  makeBroken(): Promise<StorageProvider>;
}

const badKeys = [
  '',
  '/',
  '/org-1/doc',
  'org-1/',
  'org-1//doc',
  '.',
  '..',
  'org-1/../doc',
  'org-1/./doc',
  '.tmp/doc',
  'Org-1',
  'org_1',
  'org 1',
  'org-1\\doc',
  'dóc',
  'doc.pdf',
];

/** Random test file with its known size and SHA-256. */
function testFile(sizeBytes: number) {
  const bytes = randomBytes(sizeBytes);
  return { bytes, sizeBytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}

/** Runs the shared storage contract against the provider `factories` make. */
export function describeStorageContract(name: string, factories: ContractFactories): void {
  describe(`${name} storage contract`, () => {
    let subject: ContractSubject;
    let storage: StorageProvider;

    beforeEach(async () => {
      subject = await factories.make();
      storage = subject.provider;
      await storage.prepare();
    });

    it('returns the size and SHA-256 of an upload and gives the same bytes back', async () => {
      const file = testFile(1024 * 1024 + 7);

      const result = await storage.upload('org-1/doc-1/v-1', Readable.from([file.bytes]));
      const download = await storage.download('org-1/doc-1/v-1');

      expect(result).toEqual({ sizeBytes: file.sizeBytes, sha256: file.sha256 });
      expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(download.size).toBe(file.sizeBytes);
      expect((await buffer(download.stream)).equals(file.bytes)).toBe(true);
    });

    it('stores an empty file', async () => {
      const result = await storage.upload('empty', Readable.from([]));
      const download = await storage.download('empty');

      expect(result).toEqual({ sizeBytes: 0, sha256: testFile(0).sha256 });
      expect(download.size).toBe(0);
      expect((await buffer(download.stream)).length).toBe(0);
    });

    it('downloads only the asked bytes of a file, still answering its whole size', async () => {
      const file = testFile(1024 * 1024 + 7);
      await storage.upload('org-1/export-1', Readable.from([file.bytes]));

      const middle = await storage.download('org-1/export-1', { start: 1000, end: 700_000 });
      const last = await storage.download('org-1/export-1', {
        start: file.sizeBytes - 1,
        end: file.sizeBytes - 1,
      });

      expect(middle.size).toBe(file.sizeBytes);
      expect((await buffer(middle.stream)).equals(file.bytes.subarray(1000, 700_001))).toBe(true);
      expect(last.size).toBe(file.sizeBytes);
      expect((await buffer(last.stream)).equals(file.bytes.subarray(-1))).toBe(true);
    });

    it('refuses to download a missing key with StorageNotFoundError', async () => {
      await storage.upload('org-1/doc-1/v-1', Readable.from([testFile(10).bytes]));

      await expect(storage.download('org-1/doc-1/v-2')).rejects.toBeInstanceOf(
        StorageNotFoundError,
      );
      await expect(storage.download('org-2')).rejects.toBeInstanceOf(StorageNotFoundError);
      await expect(storage.download('org-1/doc-1')).rejects.toBeInstanceOf(StorageNotFoundError);
      await expect(storage.download('org-1/doc-1/v-1/more')).rejects.toBeInstanceOf(
        StorageNotFoundError,
      );
    });

    it('releases a download when its stream is destroyed', async () => {
      await storage.upload('big', Readable.from([testFile(4 * 1024 * 1024).bytes]));
      const { stream } = await storage.download('big');
      const closed = new Promise((done) => stream.once('close', done));

      stream.destroy();

      await expect(closed).resolves.toBeUndefined();
    });

    it('replaces the file when uploading to a used key', async () => {
      const second = testFile(300);
      await storage.upload('reused', Readable.from([testFile(500).bytes]));

      await storage.upload('reused', Readable.from([second.bytes]));
      const download = await storage.download('reused');

      expect(download.size).toBe(second.sizeBytes);
      expect((await buffer(download.stream)).equals(second.bytes)).toBe(true);
    });

    it('leaves nothing behind when the upload stream fails', async () => {
      const failing = new Readable({
        read() {
          this.push(testFile(64 * 1024).bytes);
          this.destroy(new Error('connection lost'));
        },
      });

      await expect(storage.upload('failed', failing)).rejects.toThrow('connection lost');

      await expect(storage.download('failed')).rejects.toBeInstanceOf(StorageNotFoundError);
      expect(await subject.leftovers()).toEqual([]);
    });

    it('rejects an upload stream that fails before its first byte', async () => {
      const failing = new PassThrough();
      process.nextTick(() => failing.destroy(new Error('gone at once')));

      await expect(storage.upload('failed-early', failing)).rejects.toThrow('gone at once');

      await expect(storage.download('failed-early')).rejects.toBeInstanceOf(StorageNotFoundError);
      expect(await subject.leftovers()).toEqual([]);
    });

    it('leaves nothing behind when the upload stream is cancelled halfway', async () => {
      const cancelled = new PassThrough();
      cancelled.write(testFile(64 * 1024).bytes);
      const upload = storage.upload('cancelled', cancelled);

      setTimeout(() => cancelled.destroy(), 50);

      await expect(upload).rejects.toThrow();
      await expect(storage.download('cancelled')).rejects.toBeInstanceOf(StorageNotFoundError);
      expect(await subject.leftovers()).toEqual([]);
    });

    it('deletes a stored file', async () => {
      await storage.upload('to-delete', Readable.from([testFile(10).bytes]));

      await storage.delete('to-delete');

      await expect(storage.download('to-delete')).rejects.toBeInstanceOf(StorageNotFoundError);
    });

    it('treats deleting a missing file as success', async () => {
      await storage.upload('org-1/doc-1', Readable.from([testFile(10).bytes]));

      await expect(storage.delete('never/stored')).resolves.toBeUndefined();
      await expect(storage.delete('org-1')).resolves.toBeUndefined();
      await expect(storage.download('org-1/doc-1')).resolves.toMatchObject({ size: 10 });
    });

    it('says whether a file is stored under a key, without reading it', async () => {
      await storage.upload('org-1/doc-1/v-1', Readable.from([testFile(10).bytes]));
      await storage.upload('emptied', Readable.from([]));

      expect(await storage.has('org-1/doc-1/v-1')).toBe(true);
      expect(await storage.has('emptied')).toBe(true);
      expect(await storage.has('org-1/doc-1/v-2')).toBe(false);
      expect(await storage.has('org-1/doc-1')).toBe(false);
      expect(await storage.has('org-1/doc-1/v-1/more')).toBe(false);
      await storage.delete('emptied');
      expect(await storage.has('emptied')).toBe(false);
    });

    it.each(badKeys)(
      'refuses the key %j on every method with StorageInvalidKeyError',
      async (key) => {
        await expect(
          storage.upload(key, Readable.from([testFile(10).bytes])),
        ).rejects.toBeInstanceOf(StorageInvalidKeyError);
        await expect(storage.download(key)).rejects.toBeInstanceOf(StorageInvalidKeyError);
        await expect(storage.delete(key)).rejects.toBeInstanceOf(StorageInvalidKeyError);
        await expect(storage.has(key)).rejects.toBeInstanceOf(StorageInvalidKeyError);
        expect(await subject.leftovers()).toEqual([]);
      },
    );

    it('is ready on usable storage and prepares again on the next boot, keeping stored files', async () => {
      await storage.upload('kept', Readable.from([testFile(10).bytes]));

      await expect(storage.prepare()).resolves.toBeUndefined();

      expect(await storage.isReady()).toEqual({ ready: true });
      await expect(storage.download('kept')).resolves.toMatchObject({ size: 10 });
      expect(await subject.leftovers()).toEqual([]);
    });

    it('refuses to prepare storage that cannot be used and is not ready, saying why', async () => {
      const broken = await factories.makeBroken();

      await expect(broken.prepare()).rejects.toThrow();
      expect(await broken.isReady()).toEqual({
        ready: false,
        reason: expect.any(String) as string,
      });
    });
  });
}
