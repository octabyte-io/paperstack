import { Readable } from 'node:stream';
import { createLocalStorage, type StorageProvider } from '@paperstack/storage';

/** How `upload` spoils what it stores: one byte short, or one byte changed. */
type Damage = 'shorter' | 'altered';

/** An upload stored and paused before it answers, until the test lets it go. */
export interface HeldUpload {
  key: string;
  release(): void;
}

/** Real local storage that can be told to fail or to pause, to swap in for the api's own. */
export class FaultyStorage implements StorageProvider {
  /** Thrown by `upload` once it has read the whole file. */
  uploadFailure: Error | undefined;
  /** Makes `upload` store half the file, then fail as a broken stream does. */
  uploadBreaksPartway = false;
  /** Makes `upload` store a damaged file, and answer that file's own size and SHA-256. */
  uploadDamage: Damage | undefined;
  /** Thrown by `download` before any byte: storage can't be reached. */
  downloadFailure: Error | undefined;
  deleteFails = false;
  /** Keys `delete` fails for, while the rest delete fine. */
  readonly undeletable = new Set<string>();
  /** Run once a file is stored, before the upload answers: say, to trash its document meanwhile. */
  afterUpload: (() => Promise<unknown>) | undefined;
  private pausing = false;
  private readonly holding: HeldUpload[] = [];
  private readonly waiting: (() => void)[] = [];
  private readonly real: StorageProvider;

  constructor(folder: string) {
    this.real = createLocalStorage({ root: folder });
  }

  /** Stops failing and pausing, letting go of every held upload. */
  heal(): void {
    this.uploadFailure = undefined;
    this.uploadBreaksPartway = false;
    this.uploadDamage = undefined;
    this.downloadFailure = undefined;
    this.deleteFails = false;
    this.undeletable.clear();
    this.afterUpload = undefined;
    this.pausing = false;
    for (const held of [...this.holding]) held.release();
  }

  /** Holds every upload from now on once its file is stored, before it answers. */
  pause(): void {
    this.pausing = true;
  }

  /** The uploads held so far, oldest first, once there are at least `count` of them. */
  async held(count: number): Promise<HeldUpload[]> {
    while (this.holding.length < count) {
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    return [...this.holding];
  }

  async upload(...[key, stream]: Parameters<StorageProvider['upload']>) {
    if (this.uploadFailure) {
      await stream.toArray();
      throw this.uploadFailure;
    }
    const stored = await this.real.upload(key, await this.spoil(stream));
    await this.afterUpload?.();
    if (this.pausing) await this.hold(key);
    return stored;
  }

  async delete(key: string) {
    if (this.deleteFails || this.undeletable.has(key)) throw new Error('EACCES: permission denied');
    return this.real.delete(key);
  }

  async download(...[key, range]: Parameters<StorageProvider['download']>) {
    if (this.downloadFailure) throw this.downloadFailure;
    return this.real.download(key, range);
  }

  has(key: string) {
    return this.real.has(key);
  }

  prepare() {
    return this.real.prepare();
  }

  isReady() {
    return this.real.isReady();
  }

  /** The stream as this storage is told to spoil it. */
  private async spoil(stream: Readable): Promise<Readable> {
    if (!this.uploadBreaksPartway && !this.uploadDamage) return stream;
    const bytes = Buffer.concat(await stream.toArray());
    if (this.uploadBreaksPartway) {
      const half = bytes.subarray(0, Math.floor(bytes.length / 2));
      return Readable.from(
        (function* () {
          yield half;
          throw new Error('storage connection reset');
        })(),
      );
    }
    if (this.uploadDamage === 'shorter') return Readable.from([bytes.subarray(1)]);
    const altered = Buffer.from(bytes);
    altered[0] = (altered[0] ?? 0) ^ 0xff;
    return Readable.from([altered]);
  }

  private hold(key: string): Promise<void> {
    return new Promise((resolve) => {
      const held: HeldUpload = {
        key,
        release: () => {
          const at = this.holding.indexOf(held);
          if (at >= 0) this.holding.splice(at, 1);
          resolve();
        },
      };
      this.holding.push(held);
      for (const wake of this.waiting.splice(0)) wake();
    });
  }
}

/** A Node-style error with its `code`, as the file system throws. */
export const errno = (code: string) => Object.assign(new Error(`${code}: it went wrong`), { code });
