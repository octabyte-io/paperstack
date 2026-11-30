// The test's side of the PGlite thread (see pglite-worker.ts): one thread per test process,
// started on first use, held on to only while a request waits on it, so it never keeps the
// process alive by itself.
import { Worker } from 'node:worker_threads';

import {
  type PGliteFailure,
  type PGliteRequest,
  type PGliteResult,
  pgliteWorkerCode,
} from './pglite-worker.js';

/** What each request answers. */
interface Answers {
  open: number;
  query: PGliteResult | PGliteResult[];
  save: number;
  release: undefined;
  close: undefined;
}

/** A request PGlite refused, with PostgreSQL's fields. */
export class PGliteRefusal extends Error {
  constructor(readonly fields: PGliteFailure) {
    super(fields.message);
  }
}

/** What the thread sends back. */
interface Reply {
  readonly id: number;
  readonly value?: unknown;
  readonly failure?: PGliteFailure;
}

/** The PGlite thread, as the test's thread asks it things. */
export class PGliteHost {
  readonly #worker: Worker;
  readonly #waiting = new Map<
    number,
    { done: (value: unknown) => void; fail: (error: Error) => void }
  >();
  #last = 0;
  /** Why the thread stopped, once it has. */
  #stopped: Error | undefined;

  /** Starts the thread, loading PGlite from `pglite` (its address). */
  constructor(pglite: string) {
    this.#worker = new Worker(pgliteWorkerCode, { eval: true, workerData: pglite });
    this.#worker.unref();
    this.#worker.on('message', ({ id, value, failure }: Reply) => {
      const waiting = this.#waiting.get(id);
      this.#waiting.delete(id);
      if (this.#waiting.size === 0) this.#worker.unref();
      if (failure) waiting?.fail(new PGliteRefusal(failure));
      else waiting?.done(value);
    });
    const stop = (error: Error) => {
      this.#stopped ??= error;
      for (const { fail } of this.#waiting.values()) fail(this.#stopped);
      this.#waiting.clear();
    };
    this.#worker.on('error', stop);
    this.#worker.on('exit', (code) => {
      stop(new Error(`The test environment’s PGlite thread stopped (exit code ${String(code)}).`));
    });
  }

  /** Asks the thread `request`, holding the process open until it answers. */
  ask<Request extends PGliteRequest>(request: Request): Promise<Answers[Request['op']]> {
    if (this.#stopped) return Promise.reject(this.#stopped);
    const id = ++this.#last;
    if (this.#waiting.size === 0) this.#worker.ref();
    return new Promise((done, fail) => {
      this.#waiting.set(id, { done: done as (value: unknown) => void, fail });
      this.#worker.postMessage({ id, request });
    });
  }
}
