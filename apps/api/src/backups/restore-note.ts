import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { z } from 'zod';
import { organizationSubject } from '../audit/organization-subject.js';
import { AuditRecorder, bySystem, onCommandLine } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { missingFilesSchema } from './backup-manifest.js';
import { exportsToBuildKeys, namedKeys } from './named-files.js';

// Restore's note (ADR 0147): `paperstack restore` leaves it in the restored database before the
// swap, and the api's first start after the swap reads it once its migrations have run, so the
// work after a restore is done on tables as new as the code, whatever the backup's age.

/** The schema the note is kept in, beside the install's own; dropped once the note is read. */
const noteSchema = 'paperstack_restore';

const noteShape = z.object({
  backupMadeAt: z.string(),
  backupVersion: z.string(),
  replaced: z.boolean(),
  missingFiles: missingFilesSchema,
});

/** What the api does after a restore: from which backup, and the files it listed as missing. */
export type RestoreNote = z.infer<typeof noteShape>;

/** Old files written to the note in one go. */
const batchSize = 1000;

/**
 * Leaves `note` in the restored database `databaseUrl`, for the api's next start, with the keys of
 * the replaced install's files `oldFiles` (none when nothing was replaced).
 */
export async function leaveRestoreNote(
  databaseUrl: string,
  note: RestoreNote,
  oldFiles: readonly string[],
): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(`create schema ${noteSchema}`);
    await client.query(`create table ${noteSchema}.note (note jsonb not null)`);
    await client.query(`insert into ${noteSchema}.note (note) values ($1)`, [JSON.stringify(note)]);
    await client.query(`create table ${noteSchema}.old_files (key text primary key)`);
    for (let at = 0; at < oldFiles.length; at += batchSize) {
      await client.query(
        `insert into ${noteSchema}.old_files (key) select unnest($1::text[]) on conflict do nothing`,
        [oldFiles.slice(at, at + batchSize)],
      );
    }
  } finally {
    await client.end();
  }
}

const logger = new Logger('Restoring');

/**
 * Does the work after a restore when its note is in the database `client` is connected to, then
 * drops the note, all in one transaction: every session, password-reset link and email-verify
 * link is removed (invites and access tokens are kept); a thumbnail the backup listed as missing
 * loses its mark, so the worker makes it again; a logo listed as missing is cleared, so the
 * default shows; a ready export, whose ZIP no backup holds, is expired; after a restore that
 * replaced an install with data, the old install's files the
 * restored database doesn't name are put on the "files waiting to be deleted" list, for the
 * clean-up the api starts next; and "restored from backup" is recorded by System, from the command line, in each
 * organization's log. Without a note, nothing happens.
 */
export async function finishRestore(client: pg.Client, clock = new Clock()): Promise<void> {
  const { rows } = await client.query<{ found: string | null }>(
    `select to_regclass('${noteSchema}.note')::text as found`,
  );
  if (rows[0]?.found == null) return;
  await drizzle({ client }).transaction(async (tx) => {
    const notes = await tx.execute<{ note: unknown }>(`select note from ${noteSchema}.note`);
    const note = noteShape.parse(notes.rows[0]?.note);
    // A used password-reset or email-verify link is deleted when used, so every one left is unused.
    await tx.execute('delete from sessions');
    await tx.execute('delete from password_resets');
    await tx.execute('delete from verify_links');
    for (const missing of note.missingFiles) {
      if (missing.kind === 'thumbnail') {
        await tx.execute(
          sql`update document_versions set thumbnail_key = null where thumbnail_key = ${missing.storageKey}`,
        );
      } else if (missing.kind === 'logo') {
        const [organizationId = '', , logoId = ''] = missing.storageKey.split('/');
        await tx.execute(
          sql`update organizations set logo_id = null where id::text = ${organizationId} and logo_id::text = ${logoId}`,
        );
      }
    }
    // A backup never holds an export's ZIP (ADR 0142), so no restored export is ready to download.
    await tx.execute(`update exports set state = 'expired' where state = 'ready'`);
    if (note.replaced) {
      await tx.execute(
        sql`insert into files_to_delete (key, listed_at)
            select old.key, ${clock.now()} from ${sql.raw(noteSchema)}.old_files old
            where old.key not in (${sql.raw(namedKeys)})
              and old.key not in (${sql.raw(exportsToBuildKeys)})
            on conflict do nothing`,
      );
    }
    const organizations = await tx.execute<{ id: string }>(
      'select id::text as id from organizations order by id',
    );
    const recorder = new AuditRecorder(clock);
    for (const { id } of organizations.rows) {
      await recorder.record(tx, onCommandLine(bySystem(id)), {
        activity: 'organization.restored_from_backup',
        subject: await organizationSubject(tx, id),
        details: {
          backupMadeAt: note.backupMadeAt,
          backupVersion: note.backupVersion,
          replaced: note.replaced,
        },
      });
    }
    await tx.execute(`drop schema ${noteSchema} cascade`);
  });
  logger.log('Finished the restore: everyone signs in again');
}
