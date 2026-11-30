import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { FILE_DELETES_EVERY } from '../file-deletes/files-to-delete.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { STORAGE } from '../storage/storage.module.js';
import { emptyAuditLogSql } from '../testing/audit.js';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { FaultyStorage } from '../testing/faulty-storage.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { testStorageFolder } from '../testing/storage-folders.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner } from '../testing/users.js';

const now = new Date('2026-05-04T10:00:00.000Z');

describe('sweeping documents left in the trash for 30 days', () => {
  let database: TestDatabase;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  let api: INestApplication | undefined;
  let storageFolder: string;
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    owner = await addOwner(database.getConnectionUri());
  });

  beforeEach(async () => {
    await api?.close();
    api = undefined;
    await sql(
      'truncate document_text_values, document_number_values, document_user_values, document_select_values, document_date_values, document_date_time_values, document_link_values, document_yes_no_values, field_options, fields, document_tags, tags, document_version_texts, document_versions, document_people, documents, files_to_delete',
    );
    await sql(emptyAuditLogSql);
    storageFolder = testStorageFolder();
    await mkdir(storageFolder, { recursive: true });
  });

  afterAll(async () => {
    await api?.close();
    await database.stop();
  });

  /** Adds a document with its stored file (its key is its id), trashed at `deletedAt` if given. */
  async function addDocument(deletedAt?: string): Promise<string> {
    const [id = ''] = await addDocuments(database.getConnectionUri(), owner, 1);
    await writeFile(join(storageFolder, id), 'stored file');
    if (deletedAt) await putInTrash(database.getConnectionUri(), [id], owner, deletedAt);
    return id;
  }

  /** Starts the api with its clock at `now` on the given storage, which sweeps once at start. */
  async function startApiNow(options: { storage?: FaultyStorage; logger?: RecordingLogger }) {
    const clock = new TestClock();
    clock.set(now);
    api = await startApi(
      testApiEnv(database.getConnectionUri(), { STORAGE_LOCAL_PATH: storageFolder }),
      {
        logger: options.logger,
        createApp: swapProviders(
          { provide: Clock, useValue: clock },
          { provide: FILE_DELETES_EVERY, useValue: 200 },
          ...(options.storage ? [{ provide: STORAGE, useValue: options.storage }] : []),
        ),
      },
    );
  }

  const documentIds = async () =>
    (await sql('select id::text from documents order by id')).map((row) => String(row.id));
  const versionIds = async () =>
    (await sql('select document_id::text as id from document_versions order by document_id')).map(
      (row) => String(row.id),
    );
  const storedFiles = async () =>
    (await readdir(storageFolder, { withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .sort();

  it('deletes for good what was trashed over 30 days ago, and keeps the rest', async () => {
    await addDocument('2026-04-04T09:59:59Z');
    const recent = await addDocument('2026-04-04T11:00:00Z');
    const inUse = await addDocument();

    await startApiNow({});

    const kept = [recent, inUse].sort();
    expect(await documentIds()).toEqual(kept);
    expect(await versionIds()).toEqual(kept);
    await expect.poll(storedFiles).toEqual(kept);
  });

  it('deletes the thumbnails of what it deletes for good', async () => {
    const old = await addDocument('2026-04-04T09:59:59Z');
    await sql(`update document_versions set thumbnail_key = '${old}-thumbnail'`);
    await writeFile(join(storageFolder, `${old}-thumbnail`), 'webp');

    await startApiNow({});

    expect(await documentIds()).toEqual([]);
    await expect.poll(storedFiles).toEqual([]);
  });

  it('still deletes the rows when the stored file cannot be deleted, leaving it waiting until it can', async () => {
    const old = await addDocument('2026-04-04T09:59:59Z');
    const storage = new FaultyStorage(storageFolder);
    storage.deleteFails = true;
    const logger = new RecordingLogger();

    await startApiNow({ storage, logger });

    expect(await documentIds()).toEqual([]);
    expect(await versionIds()).toEqual([]);
    await expect
      .poll(() => logger.at('error'))
      .toContainEqual(expect.stringContaining(`key ${old}`));
    expect(await storedFiles()).toEqual([old]);
    expect(await sql('select key from files_to_delete')).toEqual([{ key: old }]);

    storage.heal();
    await expect.poll(storedFiles).toEqual([]);
    expect(await sql('select key from files_to_delete')).toEqual([]);
  });

  /** The audit log as saved, starters first, each with what it started. */
  const recorded = () =>
    sql(
      `select id::text, activity, doer_kind, doer_user_id, ip, subject_kind, subject_id, subject_name,
              caused_by::text, started_count, happened_at
       from audit_entries order by caused_by nulls first, subject_id`,
    );

  it('records the clean-up by System, one deletion for good per document started by it', async () => {
    const old = [
      await addDocument('2026-04-01T08:00:00Z'),
      await addDocument('2026-04-04T09:59:59Z'),
    ].sort();
    await addDocument('2026-04-04T11:00:00Z');

    await startApiNow({});

    const [cleanedUp, ...started] = await recorded();
    const byOneSystemAtOneMoment = {
      doer_kind: 'system',
      doer_user_id: null,
      ip: null,
      happened_at: now,
    };
    expect(cleanedUp).toMatchObject({
      ...byOneSystemAtOneMoment,
      activity: 'trash.cleaned_up',
      subject_kind: 'organization',
      subject_id: owner.organizationId,
      subject_name: 'Acme Docs',
      caused_by: null,
      started_count: 2,
    });
    expect(started).toMatchObject(
      old.map((id) => ({
        ...byOneSystemAtOneMoment,
        activity: 'document.deleted_for_good',
        subject_kind: 'document',
        subject_id: id,
        subject_name: 'Document now #1',
        caused_by: cleanedUp?.id,
        started_count: 0,
      })),
    );
  });

  it('sends one document.deleted by System per document, none for the clean-up itself', async () => {
    const old = [
      await addDocument('2026-04-01T08:00:00Z'),
      await addDocument('2026-04-04T09:59:59Z'),
    ].sort();

    await startApiNow({});

    const [cleanedUp] = await recorded();
    expect(
      await sql(
        `select e.name, e.version, e.doer_kind, e.doer_user_id, e.subject_kind, e.subject_id::text,
                e.data, e.happened_at, a.activity, a.caused_by::text
         from events e join audit_entries a on a.id = e.audit_entry_id order by e.subject_id`,
      ),
    ).toEqual(
      old.map((id) => ({
        name: 'document.deleted',
        version: 1,
        doer_kind: 'system',
        doer_user_id: null,
        subject_kind: 'document',
        subject_id: id,
        data: {},
        happened_at: now,
        activity: 'document.deleted_for_good',
        caused_by: cleanedUp?.id,
      })),
    );
  });

  it('records nothing on a run that deletes nothing', async () => {
    await addDocument('2026-04-04T11:00:00Z');
    await addDocument();

    await startApiNow({});

    expect(await documentIds()).toHaveLength(2);
    expect(await recorded()).toEqual([]);
  });
});
