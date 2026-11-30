import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Who a piece of work is done for, where known: a person (by user id, for their session's calls),
 * an access token (by its id) or a plugin (by name, for its plugin token's calls).
 */
type Doer = { userId: string } | { tokenId: string } | { plugin: string };

/**
 * What every log line of one piece of work shares (ADR 0130): its request id and, once known, its
 * doer. Held for the length of an api request, and of a job or an event delivery the request
 * started (only the id there).
 */
export interface RequestContext {
  readonly requestId: string;
  doer?: Doer;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Runs `work` (and everything it starts) inside `context`. */
export function runInRequestContext<T>(context: RequestContext, work: () => T): T {
  return storage.run(context, work);
}

/**
 * Runs background work under the id of the request that started it (a job's, an event's), saved
 * with it; with none (a catch-up's job, an event no request made) outside any request.
 */
export function runUnderRequestId<T>(requestId: string | null | undefined, work: () => T): T {
  return requestId ? storage.run({ requestId }, work) : storage.exit(work);
}

/** The context of the work running now; none outside a request (start-up, sweeps, timers). */
export function currentRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

/** Notes who the work running now is done for, once the guard knows; nothing outside a request. */
export function noteDoer(doer: Doer): void {
  const context = storage.getStore();
  if (context) context.doer = doer;
}
