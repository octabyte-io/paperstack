import { pipeline, Transform } from 'node:stream';
import { createLocalStorage, type StorageProvider } from '@paperstack/storage';

/** Real storage (local unless given) that lets a test step in around reading, saving and deleting files. */
export class WatchedStorage implements StorageProvider {
  /** Runs before a file is read. */
  beforeDownload: (key: string) => Promise<void> = () => Promise.resolve();
  /** Runs before a file starts being saved: no byte of it is taken until it settles. */
  beforeUpload: (key: string) => Promise<void> = () => Promise.resolve();
  /** Runs once a file is saved. */
  afterUpload: (key: string) => Promise<void> = () => Promise.resolve();
  /** Runs once a file is deleted. */
  afterDelete: (key: string) => Promise<void> = () => Promise.resolve();
  /** How many bytes of stored files have been read since the last `unwatch`. */
  bytesRead = 0;
  /** How many bytes were sent to be saved under each key, finished or not. */
  readonly bytesSent = new Map<string, number>();
  private readonly real: StorageProvider;

  /** Watches local storage in `folder`, or the storage given. */
  constructor(folder: string | StorageProvider) {
    this.real = typeof folder === 'string' ? createLocalStorage({ root: folder }) : folder;
  }

  /**
   * Holds the next file read until `resume` is called: a backup, which reads no file before its
   * database copy is made, is then paused right after that copy. `reached` resolves once it is.
   */
  pauseNextRead(): { reached: Promise<void>; resume: () => void } {
    const held = Promise.withResolvers<undefined>();
    const reached = Promise.withResolvers<undefined>();
    const before = this.beforeDownload;
    this.beforeDownload = async (key) => {
      this.beforeDownload = before;
      reached.resolve(undefined);
      await held.promise;
      await before(key);
    };
    return {
      reached: reached.promise,
      resume: () => {
        held.resolve(undefined);
      },
    };
  }

  /** Stops stepping in. */
  unwatch(): void {
    this.beforeDownload = () => Promise.resolve();
    this.beforeUpload = () => Promise.resolve();
    this.afterUpload = () => Promise.resolve();
    this.afterDelete = () => Promise.resolve();
    this.bytesRead = 0;
  }

  async upload(...[key, stream]: Parameters<StorageProvider['upload']>) {
    await this.beforeUpload(key);
    this.bytesSent.set(key, 0);
    const counted = new Transform({
      transform: (chunk: Buffer, _encoding, done) => {
        this.bytesSent.set(key, (this.bytesSent.get(key) ?? 0) + chunk.length);
        done(null, chunk);
      },
    });
    pipeline(stream, counted, () => undefined);
    const result = await this.real.upload(key, counted);
    await this.afterUpload(key);
    return result;
  }

  async download(...[key, range]: Parameters<StorageProvider['download']>) {
    await this.beforeDownload(key);
    const file = await this.real.download(key, range);
    // Counts each chunk as the reader takes it (plus what the stream reads ahead).
    const counted = new Transform({
      transform: (chunk: Buffer, _encoding, done) => {
        this.bytesRead += chunk.length;
        done(null, chunk);
      },
    });
    // Errors reach the reader through `counted`; a reader that stops early closes the file.
    pipeline(file.stream, counted, () => undefined);
    return { ...file, stream: counted };
  }

  has(key: string) {
    return this.real.has(key);
  }

  async delete(key: string) {
    await this.real.delete(key);
    await this.afterDelete(key);
  }

  prepare() {
    return this.real.prepare();
  }

  isReady() {
    return this.real.isReady();
  }
}
