import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { finished, pipeline } from 'node:stream/promises';
import type { Terminal } from '../cli/command.js';
import { newestOwnMigrationAt } from '../database/migrate.js';
import { isOutOfRoom } from './backup-folders.js';
import type { BackupManifest } from './backup-manifest.js';
import { type BackupRead, notRestorable, readBackupThrough } from './backup-reader.js';
import {
  damagedFailure,
  endsEarly,
  notRestorableFailure,
  ranOutOfRoom,
} from './restore-refusals.js';

// The first step of a restore (ADR 0147): the whole backup unpacked into a hidden working folder
// inside the backups folder and checked, before anything in the install changes.

/** The names of restore's working folders in the backups folder start with this. */
const workingPrefix = '.restore-';

/** Makes a new working folder in `backups`, readable by its owner only. */
export const makeWorkingFolder = (backups: string) => mkdtemp(join(backups, workingPrefix));

/** Deletes the working folders in `backups` that restores which died left behind. */
export async function removeLeftWorkingFolders(backups: string): Promise<void> {
  for (const name of await readdir(backups).catch(() => [])) {
    if (name.startsWith(workingPrefix)) {
      await rm(join(backups, name), { recursive: true, force: true });
    }
  }
}

/** Where and how `unpack` unpacks a backup. */
export interface Unpacking {
  /** The working folder it unpacks into, inside the backups folder `backups`. */
  working: string;
  backups: string;
  /** The free room on the backups folder's disk, in bytes. */
  room: number;
  /** Where to find `pg_restore`. */
  path: string | undefined;
  /** Where a damaged backup's bad entries are named. */
  terminal: Terminal | undefined;
}

/**
 * Reads the backup whose bytes `bytes` gives to the end, unpacking each file into the working
 * folder, and checks it: whole, undamaged and restorable by this version. Throws the refusal
 * otherwise, or `no_room` once its files outgrow the room on the disk.
 */
export async function unpack(
  bytes: AsyncIterable<Buffer>,
  { working, backups, room, path, terminal }: Unpacking,
): Promise<{ read: BackupRead; manifest: BackupManifest }> {
  const outside: string[] = [];
  let written = 0;
  async function* counted(body: AsyncIterable<Buffer>) {
    for await (const chunk of body) {
      written += chunk.length;
      if (written > room) throw ranOutOfRoom(backups);
      yield chunk;
    }
  }
  let read: BackupRead;
  try {
    read = await readBackupThrough(bytes, {
      path,
      keep: async (entry, body) => {
        const target = resolve(working, entry);
        if (!target.startsWith(`${working}${sep}`)) {
          outside.push(entry);
          await finished(Readable.from(body).resume());
          return;
        }
        await mkdir(dirname(target), { recursive: true });
        await pipeline(Readable.from(counted(body)), createWriteStream(target));
      },
    });
  } catch (error) {
    if (isOutOfRoom(error)) throw ranOutOfRoom(backups);
    throw error;
  }
  if (read.endsEarlyAfter !== undefined) throw endsEarly(read.endsEarlyAfter);
  const damaged = [
    ...read.damaged,
    ...outside.map((entry) => ({ entry, problem: "its path leads out of the backup's folder" })),
  ];
  if (damaged.length > 0) throw damagedFailure(damaged, terminal);
  const cannot = notRestorable(read, newestOwnMigrationAt());
  if (cannot !== undefined) throw notRestorableFailure(cannot);
  if (read.manifest === undefined) throw damagedFailure(damaged, terminal);
  return { read, manifest: read.manifest };
}
