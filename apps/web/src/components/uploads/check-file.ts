import { type DuplicateMatch, DuplicatesAnswer } from '@/upload-answer';

/**
 * Works out `file`'s fingerprint in a Web Worker of its own. Answers nothing when it couldn't be
 * worked out (the check can't run). Returns how to stop it; a stopped one never answers.
 */
export function fingerprintInWorker(file: File): {
  result: Promise<string | undefined>;
  cancel: () => void;
} {
  let worker: Worker;
  try {
    worker = new Worker(new URL('./fingerprint.worker.ts', import.meta.url));
  } catch {
    return { result: Promise.resolve(undefined), cancel: () => undefined };
  }
  const result = new Promise<string | undefined>((resolve) => {
    worker.addEventListener('message', (event: MessageEvent<unknown>) => {
      resolve(typeof event.data === 'string' ? event.data : undefined);
      worker.terminate();
    });
    worker.addEventListener('error', () => {
      resolve(undefined);
      worker.terminate();
    });
  });
  worker.postMessage(file);
  return {
    result,
    cancel: () => {
      worker.terminate();
    },
  };
}

/**
 * Asks the api which documents already keep a file with fingerprint `sha256`
 * (`GET /api/v1/uploads/duplicates`): none is an empty list, and nothing means the check failed,
 * so the file is sent as usual. A plain `fetch`, not the shared client: an ended session or a lost
 * role is left to the upload itself, whose answer the upload line acts on (turning the leave
 * warning off before going to sign-in).
 */
export async function findDuplicates(
  sha256: string,
): Promise<readonly DuplicateMatch[] | undefined> {
  try {
    const query = new URLSearchParams({ sha256 }).toString();
    const answer = await fetch(`/api/v1/uploads/duplicates?${query}`);
    if (answer.status !== 200) return undefined;
    return DuplicatesAnswer.safeParse(await answer.json()).data?.duplicateOf;
  } catch {
    return undefined;
  }
}
