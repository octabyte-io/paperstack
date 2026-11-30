import { afterEach, describe, expect, it, vi } from 'vitest';
import { kept } from '@/testing/upload-line';
import { findDuplicates, fingerprintInWorker } from './check-file';

const sha256 = 'a'.repeat(64);

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The browser's `fetch`, answering every request with `answer` and noting the addresses asked. */
function fakeFetch(answer: () => Promise<Response>) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', (address: string) => {
    asked.push(address);
    return answer();
  });
  return asked;
}

describe('asking the api whether a file is a Duplicate', () => {
  it('asks about the fingerprint and answers the documents already keeping it', async () => {
    const asked = fakeFetch(() => Promise.resolve(Response.json({ duplicateOf: [kept] })));

    await expect(findDuplicates(sha256)).resolves.toEqual([kept]);
    expect(asked).toEqual([`/api/v1/uploads/duplicates?sha256=${sha256}`]);
  });

  it('answers an empty list when no document keeps it', async () => {
    fakeFetch(() => Promise.resolve(Response.json({ duplicateOf: [] })));

    await expect(findDuplicates(sha256)).resolves.toEqual([]);
  });

  it("answers nothing (the check can't run) when the api refuses or fails", async () => {
    fakeFetch(() => Promise.resolve(Response.json({ code: 'not_allowed' }, { status: 403 })));
    await expect(findDuplicates(sha256)).resolves.toBeUndefined();

    fakeFetch(() => Promise.resolve(new Response(null, { status: 502 })));
    await expect(findDuplicates(sha256)).resolves.toBeUndefined();
  });

  it("answers nothing when the answer isn't one, or the request breaks off", async () => {
    fakeFetch(() => Promise.resolve(Response.json({ duplicateOf: [{ title: 'No id' }] })));
    await expect(findDuplicates(sha256)).resolves.toBeUndefined();

    fakeFetch(() => Promise.resolve(new Response('<html>', { status: 200 })));
    await expect(findDuplicates(sha256)).resolves.toBeUndefined();

    fakeFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(findDuplicates(sha256)).resolves.toBeUndefined();
  });
});

/** The browser's Web Worker, faked: what it was sent, whether it was stopped, and its answers. */
class FakeWorker extends EventTarget {
  static made: FakeWorker[] = [];
  sent: unknown[] = [];
  terminated = false;

  constructor() {
    super();
    FakeWorker.made.push(this);
  }
  postMessage(message: unknown) {
    this.sent.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  /** The worker answers `data`. */
  answer(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

/** A Web Worker that can be made, and the one made for the last file. */
function fakeWorkers() {
  FakeWorker.made = [];
  vi.stubGlobal('Worker', FakeWorker);
  return () => {
    const worker = FakeWorker.made.at(-1);
    if (!worker) throw new Error('No worker was made');
    return worker;
  };
}

const file = new File(['abc'], 'invoice.pdf');

describe("working out a file's fingerprint", () => {
  it('sends the file to a worker of its own and answers its fingerprint, then stops it', async () => {
    const worker = fakeWorkers();
    const { result } = fingerprintInWorker(file);

    expect(worker().sent).toEqual([file]);
    worker().answer(sha256);
    await expect(result).resolves.toBe(sha256);
    expect(worker().terminated).toBe(true);
  });

  it("answers nothing (the check can't run) when the worker fails or answers no fingerprint", async () => {
    const worker = fakeWorkers();

    const failed = fingerprintInWorker(file);
    worker().dispatchEvent(new Event('error'));
    await expect(failed.result).resolves.toBeUndefined();
    expect(worker().terminated).toBe(true);

    const odd = fingerprintInWorker(file);
    worker().answer({ not: 'a fingerprint' });
    await expect(odd.result).resolves.toBeUndefined();
  });

  it('answers nothing when no worker can be made', async () => {
    vi.stubGlobal(
      'Worker',
      class extends FakeWorker {
        constructor() {
          super();
          throw new Error('Workers are off');
        }
      },
    );

    await expect(fingerprintInWorker(file).result).resolves.toBeUndefined();
  });

  it('stops the worker when cancelled', () => {
    const worker = fakeWorkers();

    fingerprintInWorker(file).cancel();

    expect(worker().terminated).toBe(true);
  });
});
