import { createReadStream } from 'node:fs';
import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { StorageProvider } from '@paperstack/storage';
import { type CommandFailure, HintedFailure } from '../cli/command.js';

// The last steps of a restore (ADR 0147): the files put back by key into storage, then the swap
// of the restored install in from the working folder.

/**
 * Puts every file under `folder` into `storage`, under its path inside `folder` as its key, adding
 * each key to `put` as it starts.
 */
export async function putFilesBack(
  storage: StorageProvider,
  folder: string,
  put: string[],
): Promise<void> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    const key = relative(folder, full).split(sep).join('/');
    put.push(key);
    await storage.upload(key, createReadStream(full));
  }
}

/** The parts of the install the swap puts back, in order. */
const swapParts = ['the database', 'the plugins folder', 'the OCR languages folder'] as const;

/** The steps of the swap. */
export interface Swap {
  database: () => Promise<void>;
  /** The plugins and OCR languages folders the backup's copies replace. */
  plugins: string;
  ocrLanguages: string;
  restart: () => Promise<void>;
}

/**
 * Swaps the restored install in from `working`: the database, then the plugins and OCR languages
 * folders, then asks the api to restart. A failure names which parts are back and which aren't.
 */
export async function swapIn(working: string, swap: Swap): Promise<void> {
  const back: string[] = [];
  try {
    await swap.database();
    back.push(swapParts[0]);
    await replaceFolder(swap.plugins, join(working, 'plugins'));
    back.push(swapParts[1]);
    await replaceFolder(swap.ocrLanguages, join(working, 'ocr-languages'));
    back.push(swapParts[2]);
    await swap.restart();
  } catch (error) {
    throw swapFailed(back, error);
  }
}

/** Empties the folder `target` (making it if missing) and copies what `from` holds into it. */
async function replaceFolder(target: string, from: string): Promise<void> {
  await mkdir(target, { recursive: true });
  for (const name of await readdir(target)) {
    await rm(join(target, name), { recursive: true, force: true });
  }
  for (const name of await readdir(from).catch(() => [])) {
    await cp(join(from, name), join(target, name), { recursive: true });
  }
}

/** The failure of a swap that put `back` back from the backup before `error`. */
function swapFailed(back: readonly string[], error: unknown): CommandFailure {
  const why = error instanceof Error ? error.message : String(error);
  if (back.length === 0) {
    return new HintedFailure(
      'internal_error',
      `the restored database couldn't be swapped in (${why}); nothing was changed`,
      'run the same restore again once the cause is fixed.',
    );
  }
  const notBack = swapParts.filter((part) => !back.includes(part));
  const are = (parts: readonly string[]) =>
    `${parts.join(' and ')} ${parts.length === 1 ? 'is' : 'are'}`;
  return new HintedFailure(
    'internal_error',
    notBack.length === 0
      ? `everything is back from the backup, but the api couldn't be asked to restart (${why})`
      : `the swap stopped (${why}): ${are(back)} back from the backup, ${are(notBack)} not`,
    'restart the api (docker compose restart api), then check the install.',
  );
}
