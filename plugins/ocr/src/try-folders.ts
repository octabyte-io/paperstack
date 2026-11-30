// OCR's temp folders: each try (a run's listing step or one page) downloads the version into a
// folder of its own, deleted when the try ends, whether it worked or not. The folders sit under one
// folder per plugin process, named by its process id, so a process starting clears the folders a
// crashed one left without touching those of a process still running (another copy of OCR, or
// another test file).
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Where OCR keeps the temp folders of every plugin process. */
const tempPlace = () => join(tmpdir(), 'paperstack-ocr');

/** Whether process `pid` is running (a process of another user's included). */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Runs `work` with a new empty folder of its own, readable by this user only, and deletes the
 * folder once `work` ends, whether it worked or threw.
 */
export async function inTryFolder<T>(work: (folder: string) => Promise<T>): Promise<T> {
  const processFolder = join(tempPlace(), String(process.pid));
  await mkdir(processFolder, { recursive: true, mode: 0o700 });
  const folder = await mkdtemp(join(processFolder, 'try-'));
  try {
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * Deletes the temp folders a plugin process that is no longer running left behind, as one that
 * crashed does. Run as the plugin's code loads; a folder that can't be deleted is left for the next
 * start.
 */
export async function clearLeftovers(): Promise<void> {
  const names = await readdir(tempPlace()).catch(() => [] as string[]);
  const left = names.filter((name) => {
    const pid = Number(name);
    return !Number.isSafeInteger(pid) || pid <= 0 || !isRunning(pid);
  });
  await Promise.all(
    left.map((name) =>
      rm(join(tempPlace(), name), { recursive: true, force: true }).catch(() => undefined),
    ),
  );
}
