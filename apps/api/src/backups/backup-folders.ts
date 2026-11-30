import { randomUUID } from 'node:crypto';
import { mkdir, rm, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HintedFailure } from '../cli/command.js';

// What `paperstack backup` and `paperstack restore` share about the folders they write and the
// room on their disks, and about stopping on Ctrl+C (ADR 0151).

/**
 * The api can't write `folder`, the `what` the command writes; `again` says what to run once its
 * owner is fixed ("run the backup again").
 */
function folderNotWritable(what: string, folder: string, again: string): HintedFailure {
  const uid = String(process.getuid?.());
  return new HintedFailure(
    'folder_not_writable',
    `the api can't write the ${what} ${folder} (it runs as uid ${uid})`,
    `make that folder belong to uid ${uid} on the server (sudo chown -R ${uid}:${uid} on it), then ${again}.`,
  );
}

/**
 * Makes sure the api can write `folder` (the `what` the command writes), making it when missing;
 * refuses with `folder_not_writable` otherwise (Docker makes a missing folder owned by root).
 * `again` says what to run once its owner is fixed.
 */
export async function expectWritable(what: string, folder: string, again: string): Promise<void> {
  try {
    await mkdir(folder, { recursive: true });
    const probe = join(folder, `.paperstack-write-check-${randomUUID()}`);
    await writeFile(probe, '', { flag: 'wx' });
    await rm(probe);
  } catch {
    throw folderNotWritable(what, folder, again);
  }
}

/** The free room on the disk of `folder`, in bytes. */
export async function freeRoomOf(folder: string): Promise<number> {
  const { bavail, bsize } = await statfs(folder);
  return bavail * bsize;
}

/** Whether `error` is a disk out of room (or over its quota) while writing. */
export const isOutOfRoom = (error: unknown) => {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOSPC' || code === 'EDQUOT';
};

/**
 * `bytes` as they come, until `stop` fires: reading then ends at once with the failure `stopped`
 * makes, even while it waits for more (standard input, or a file storage holds back).
 */
export async function* untilStopped(
  bytes: AsyncIterable<Buffer>,
  stop: AbortSignal | undefined,
  stopped: () => Error,
): AsyncIterable<Buffer> {
  if (stop === undefined) {
    yield* bytes;
    return;
  }
  const iterator = bytes[Symbol.asyncIterator]();
  const stopping = new Promise<never>((_, reject) => {
    if (stop.aborted) reject(stopped());
    stop.addEventListener(
      'abort',
      () => {
        reject(stopped());
      },
      { once: true },
    );
  });
  stopping.catch(() => undefined);
  try {
    for (;;) {
      const next = await Promise.race([iterator.next(), stopping]);
      if (next.done === true) return;
      yield next.value;
    }
  } finally {
    // Not waited for: a read still waiting for bytes may never end.
    void iterator.return?.();
  }
}
