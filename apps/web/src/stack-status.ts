import type { Health } from '@paperstack/ui/components/status';
import { createApiClient, quickCheck } from '@/lib/api/client';

/** What the status page shows. */
export interface StackStatus {
  web: Health;
  api: Health;
  apiVersion?: string;
  database: Health;
  /** Whether files can be stored; never says which storage the install uses. */
  storage: Health;
  /** Whether the queue server (Valkey) answers: new thumbnails and file text wait while it is down. */
  queue: Health;
}

/** The api's liveness answer; `undefined` when it can't be reached or answers nonsense. */
async function callHealth(apiUrl: string, headers: Headers) {
  try {
    return (await createApiClient(apiUrl).GET('/api/health', { ...quickCheck(), headers })).data;
  } catch {
    return undefined;
  }
}

/** The api's readiness answer, given with both 200 and 503; `undefined` when there is none. */
async function callReady(apiUrl: string, headers: Headers) {
  try {
    const { data, error } = await createApiClient(apiUrl).GET('/api/ready', {
      ...quickCheck(),
      headers,
    });
    if (data) return data;
    return 'checks' in error ? error : undefined;
  } catch {
    return undefined;
  }
}

/** One readiness check as a row status: unknown when the api gave no answer for it. */
function checkStatus(
  ready: Awaited<ReturnType<typeof callReady>>,
  check: 'database' | 'storage' | 'queue',
): Health {
  switch (ready?.checks[check]) {
    case 'ok':
      return 'up';
    case 'down':
      return 'down';
    default:
      return 'unknown';
  }
}

/**
 * Checks the stack by calling the api directly on its internal address. Web is up by definition:
 * this code runs inside it. `headers` go with each call (the request's id).
 */
export async function checkStack(apiUrl: string, headers: Headers): Promise<StackStatus> {
  const [health, ready] = await Promise.all([
    callHealth(apiUrl, headers),
    callReady(apiUrl, headers),
  ]);
  if (health?.status !== 'ok') {
    return { web: 'up', api: 'down', database: 'unknown', storage: 'unknown', queue: 'unknown' };
  }
  return {
    web: 'up',
    api: 'up',
    apiVersion: health.version,
    database: checkStatus(ready, 'database'),
    storage: checkStatus(ready, 'storage'),
    queue: checkStatus(ready, 'queue'),
  };
}

/**
 * Which part of the stack is not answering and what to check, most basic part first, in one
 * sentence or a few; nothing while every part answers.
 */
export function stackProblem(stack: StackStatus): string | undefined {
  if (stack.api !== 'up') {
    return "The API is not answering, so documents can't be opened or uploaded. The web app is still up. Check that the api container is running.";
  }
  if (stack.database !== 'up') {
    return "The database is not answering, so documents can't be opened or uploaded. Check that the database container is running.";
  }
  if (stack.storage !== 'up') {
    return "Storage is not answering, so files can't be stored or downloaded. Check the api log and that the storage the api uses is reachable.";
  }
  if (stack.queue !== 'up') {
    return 'The queue server is not answering. New thumbnails and file text wait until it is back. Documents still open and upload. Check that the valkey container is running.';
  }
  return undefined;
}
