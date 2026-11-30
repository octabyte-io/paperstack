import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { addDocuments } from '../testing/documents.js';
import { migrateUpTo } from '../testing/migrations.js';
import {
  queryTestDatabase,
  startEmptyTestDatabase,
  type TestDatabase,
} from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';
import { migrateDatabase } from './migrate.js';
import { addOwner, addPerson, signIn, signInAs } from '../testing/users.js';

describe('upgrading an install that has an owner', () => {
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('leaves an owner from before verify email unverified, with no verify link', async () => {
    const url = database.getConnectionUri();
    await migrateUpTo(url, '0005_sessions_public_id');
    const owner = await addOwner(url);
    // The install really is from before verify email: its users have no verified mark yet.
    expect(
      await queryTestDatabase(
        url,
        `select column_name from information_schema.columns
         where table_name = 'users' and column_name = 'verified_at'`,
      ),
    ).toEqual([]);

    api = await startApi(testApiEnv(url), { createApp: swapProviders() });
    const response = await fetch(`${await api.getUrl()}/api/v1/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: owner.email, password: owner.password }),
    });
    const cookie = (response.headers.getSetCookie()[0] ?? '').split(';')[0] ?? '';
    const me = await fetch(`${await api.getUrl()}/api/v1/me`, { headers: { cookie } });

    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({
      user: { id: owner.userId, emailVerified: false },
    });
    expect(await queryTestDatabase(url, `select user_id from verify_links`)).toEqual([]);
  });
});

describe('upgrading an install that has documents from before titles', () => {
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('gives each document its file name, a title without the extension, and who last changed it', async () => {
    const url = database.getConnectionUri();
    await migrateUpTo(url, '0014_organization_logo');
    const owner = await addOwner(url);
    const names = ['scan_0042.pdf', 'README', 'archive.tar.gz', '.bashrc', 'notes .txt'];
    for (const [index, name] of names.entries()) {
      await queryTestDatabase(
        url,
        `with added as (
           insert into documents (organization_id, name, created_by, created_at, updated_at)
           values ($1, $2, $3, $4, $4) returning id, organization_id, created_by
         )
         insert into document_versions (document_id, organization_id, version_number, storage_key,
                                        mime_type, size_bytes, sha256, created_by)
         select id, organization_id, 1, id::text, 'application/pdf', 10, '${'a'.repeat(64)}', created_by
         from added`,
        [owner.organizationId, name, owner.userId, `2026-10-0${String(index + 1)}T09:00:00Z`],
      );
    }

    api = await startApi(testApiEnv(url), { createApp: swapProviders() });
    const cookie = await signInAs(await api.getUrl(), owner.email, owner.password);
    const response = await fetch(`${await api.getUrl()}/api/v1/documents`, { headers: { cookie } });

    expect(response.status).toBe(200);
    const { items } = (await response.json()) as { items: Record<string, unknown>[] };
    const ann = { id: owner.userId, name: 'Ann Lee', deactivated: false };
    expect(items.map(({ title, fileName }) => [title, fileName])).toEqual([
      ['notes', 'notes .txt'],
      ['.bashrc', '.bashrc'],
      ['archive.tar', 'archive.tar.gz'],
      ['README', 'README'],
      ['scan_0042', 'scan_0042.pdf'],
    ]);
    expect(items[4]).toEqual({
      id: expect.any(String) as unknown,
      title: 'scan_0042',
      fileName: 'scan_0042.pdf',
      description: '',
      mimeType: 'application/pdf',
      sizeBytes: 10,
      versionNumber: 1,
      versionId: expect.any(String) as unknown,
      thumbnailUrl: null,
      thumbnailPending: true,
      createdAt: '2026-10-01T09:00:00.000Z',
      createdBy: ann,
      updatedAt: '2026-10-01T09:00:00.000Z',
      updatedBy: ann,
      tags: [],
      folder: null,
      values: [],
      level: 'manage',
      limited: false,
      pluginsCanSee: true,
    });
  });
});

describe('upgrading an install that has documents from before folders', () => {
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('leaves every document in no folder, with the folders table and its indexes in place', async () => {
    const url = database.getConnectionUri();
    await migrateUpTo(url, '0017_tags_newest_index');
    const owner = await addOwner(url);
    const added = await addDocuments(url, owner, 3, undefined, { olderInstall: true });

    api = await startApi(testApiEnv(url), { createApp: swapProviders() });
    const cookie = await signInAs(await api.getUrl(), owner.email, owner.password);
    const documentsAnswer = await fetch(`${await api.getUrl()}/api/v1/documents`, {
      headers: { cookie },
    });
    const foldersAnswer = await fetch(`${await api.getUrl()}/api/v1/folders`, {
      headers: { cookie },
    });

    expect(documentsAnswer.status).toBe(200);
    const { items } = (await documentsAnswer.json()) as { items: { id: string }[] };
    expect(items.map(({ id }) => id).sort()).toEqual([...added].sort());
    expect(await foldersAnswer.json()).toEqual({
      items: [],
      nextCursor: null,
      topDocumentCount: added.length,
    });
    expect(
      await queryTestDatabase(
        url,
        `select count(*)::int as count from documents where folder_id is not null`,
      ),
    ).toEqual([{ count: 0 }]);
    expect(
      await queryTestDatabase(
        url,
        `select indexname, indexdef from pg_indexes
         where indexname in ('folders_place', 'documents_folder') order by indexname`,
      ),
    ).toEqual([
      {
        indexname: 'documents_folder',
        indexdef:
          'CREATE INDEX documents_folder ON public.documents USING btree (organization_id, folder_id, created_at DESC NULLS LAST, id DESC NULLS LAST) WHERE (deleted_at IS NULL)',
      },
      {
        indexname: 'folders_place',
        indexdef:
          'CREATE INDEX folders_place ON public.folders USING btree (organization_id, parent_id, lower(name))',
      },
    ]);
  });
});

describe('upgrading an install that has documents from before versions kept their file name', () => {
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it("gives each existing version its document's file name and no Change note", async () => {
    const url = database.getConnectionUri();
    await migrateUpTo(url, '0031_versions_sha256_index');
    const owner = await addOwner(url);
    const [id] = await addDocuments(url, owner, 1, undefined, { olderInstall: true });
    await queryTestDatabase(url, `update documents set file_name = 'Signed lease.pdf'`);

    api = await startApi(testApiEnv(url), { createApp: swapProviders() });

    expect(
      await queryTestDatabase(
        url,
        `select document_id::text, version_number, file_name, change_note from document_versions`,
      ),
    ).toEqual([
      { document_id: id, version_number: 1, file_name: 'Signed lease.pdf', change_note: '' },
    ]);
  });
});

describe('upgrading an install that has documents from before thumbnails', () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
  });

  afterAll(async () => {
    await database.stop();
  });

  it('keeps every version with no thumbnail yet and none failed, so each one is still to make', async () => {
    const url = database.getConnectionUri();
    await migrateUpTo(url, '0032_version_file_name');
    const owner = await addOwner(url);
    await addDocuments(url, owner, 2);

    await migrateDatabase(url);

    expect(
      await queryTestDatabase(
        url,
        'select thumbnail_key, thumbnail_failed_at from document_versions',
      ),
    ).toEqual([
      { thumbnail_key: null, thumbnail_failed_at: null },
      { thumbnail_key: null, thumbnail_failed_at: null },
    ]);
  });
});

describe('upgrading an install that has documents from before search', () => {
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('finds a document added before the upgrade straight away, ignoring accents', async () => {
    const url = database.getConnectionUri();
    await migrateUpTo(url, '0034_version_restored_from');
    const owner = await addOwner(url);
    const [id] = await addDocuments(url, owner, 1);
    await queryTestDatabase(
      url,
      `update documents set title = 'Café contract', file_name = 'Café contract.pdf'`,
    );

    api = await startApi(testApiEnv(url), { createApp: swapProviders() });
    const cookie = await signInAs(await api.getUrl(), owner.email, owner.password);
    const response = await fetch(`${await api.getUrl()}/api/v1/search?q=cafe`, {
      headers: { cookie },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ items: [{ id }], nextCursor: null });
  });
});

describe('upgrading an install from before the audit log', () => {
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('starts an empty audit log, guarded by its triggers, with nothing made up from what was there', async () => {
    const url = database.getConnectionUri();
    await migrateUpTo(url, '0037_file_texts');
    const owner = await addOwner(url);
    await addDocuments(url, owner, 2);
    await queryTestDatabase(
      url,
      `insert into tags (organization_id, name, color, created_by) values ($1, 'Paid', 'green', $2)`,
      [owner.organizationId, owner.userId],
    );

    api = await startApi(testApiEnv(url));
    const cookie = await signInAs(await api.getUrl(), owner.email, owner.password);
    const response = await fetch(`${await api.getUrl()}/api/v1/audit-entries`, {
      headers: { cookie },
    });

    // Only the sign-in made to read it: nothing from before the upgrade.
    const { items, nextCursor } = (await response.json()) as {
      items: { activity: string }[];
      nextCursor: string | null;
    };
    expect({ status: response.status, activities: items.map(({ activity }) => activity) }).toEqual({
      status: 200,
      activities: ['user.signed_in'],
    });
    expect(nextCursor).toBeNull();
    expect(
      await queryTestDatabase(
        url,
        `select tgname from pg_trigger where tgrelid = 'audit_entries'::regclass and not tgisinternal order by tgname`,
      ),
    ).toEqual([{ tgname: 'audit_entries_no_truncate' }, { tgname: 'audit_entries_unchangeable' }]);
    await expect(queryTestDatabase(url, 'truncate audit_entries')).rejects.toThrow(
      /Audit entries can't be changed or removed/,
    );
  });
});

describe('upgrading an install that has folders from before folder access', () => {
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('leaves every folder open, naming nobody, so everyone still sees every folder', async () => {
    const url = database.getConnectionUri();
    await migrateUpTo(url, '0038_audit_entries');
    const owner = await addOwner(url);
    const [hr] = await queryTestDatabase(
      url,
      `insert into folders (organization_id, name, created_by) values ($1, 'HR', $2) returning id::text`,
      [owner.organizationId, owner.userId],
    );
    await queryTestDatabase(
      url,
      `insert into folders (organization_id, parent_id, name, created_by) values ($1, $2, 'Payroll', $3)`,
      [owner.organizationId, hr?.id, owner.userId],
    );
    const ali = await addPerson(url, owner.organizationId, 'member', { email: 'ali@example.com' });

    api = await startApi(testApiEnv(url));
    const answer = await fetch(`${await api.getUrl()}/api/v1/folders`, {
      headers: { cookie: await signIn(await api.getUrl(), ali) },
    });

    expect(answer.status).toBe(200);
    const { items } = (await answer.json()) as { items: { name: string; limited: boolean }[] };
    expect(items.map(({ name, limited }) => ({ name, limited }))).toEqual([
      { name: 'HR', limited: false },
      { name: 'Payroll', limited: false },
    ]);
    expect(await queryTestDatabase(url, `select * from folder_people`)).toEqual([]);
  });
});

describe('upgrading an install that has folder access from before levels', () => {
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('starts at the Default level Delete, so nobody loses anything they could do', async () => {
    const url = database.getConnectionUri();
    await migrateUpTo(url, '0041_trash_left_to_owner_and_admins');
    const owner = await addOwner(url);
    const sara = await addPerson(url, owner.organizationId, 'member', {
      email: 'sara@example.com',
    });
    const vic = await addPerson(url, owner.organizationId, 'viewer', { email: 'vic@example.com' });
    const [hr] = await queryTestDatabase(
      url,
      `insert into folders (organization_id, name, created_by, limited)
       values ($1, 'HR', $2, true) returning id::text`,
      [owner.organizationId, owner.userId],
    );
    await queryTestDatabase(
      url,
      `insert into folders (organization_id, name, created_by) values ($1, 'Sales', $2)`,
      [owner.organizationId, owner.userId],
    );
    await queryTestDatabase(
      url,
      `insert into folder_people (folder_id, membership_id, level) values ($1, $2, 'delete')`,
      [hr?.id, sara.membershipId],
    );

    api = await startApi(testApiEnv(url), { createApp: swapProviders() });
    const levelsOf = async (person: { email: string; password: string }) => {
      const cookie = await signIn(await api.getUrl(), person);
      const read = async (path: string) => {
        const answer = await fetch(`${await api.getUrl()}${path}`, { headers: { cookie } });
        return (await answer.json()) as {
          topLevel: string;
          items: { name: string; level: string }[];
        };
      };
      const { items } = await read('/api/v1/folders');
      return {
        top: (await read('/api/v1/me')).topLevel,
        folders: items.map(({ name, level }) => [name, level]),
      };
    };

    expect(await queryTestDatabase(url, `select default_level from organizations`)).toEqual([
      { default_level: 'delete' },
    ]);
    expect(await levelsOf(sara)).toEqual({
      top: 'delete',
      folders: [
        ['HR', 'delete'],
        ['Sales', 'delete'],
      ],
    });
    expect(await levelsOf(vic)).toEqual({ top: 'download', folders: [['Sales', 'download']] });
    expect(await levelsOf(owner)).toEqual({
      top: 'manage',
      folders: [
        ['HR', 'manage'],
        ['Sales', 'manage'],
      ],
    });
  });
});

describe('upgrading an install that has documents from before document access', () => {
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('leaves every document following its folder, naming nobody, so everyone still sees it', async () => {
    const url = database.getConnectionUri();
    await migrateUpTo(url, '0042_organization_default_level');
    const owner = await addOwner(url);
    const ids = await addDocuments(url, owner, 2);
    const ali = await addPerson(url, owner.organizationId, 'member', { email: 'ali@example.com' });

    api = await startApi(testApiEnv(url), { createApp: swapProviders() });
    const answer = await fetch(`${await api.getUrl()}/api/v1/documents`, {
      headers: { cookie: await signIn(await api.getUrl(), ali) },
    });

    expect(answer.status).toBe(200);
    const { items } = (await answer.json()) as { items: { id: string; limited: boolean }[] };
    expect(items.map(({ id, limited }) => ({ id, limited }))).toEqual(
      expect.arrayContaining(ids.map((id) => ({ id, limited: false }))),
    );
    expect(items).toHaveLength(2);
    expect(await queryTestDatabase(url, `select * from document_people`)).toEqual([]);
  });
});

describe('upgrading an install that has file text from before it kept whether it was cut', () => {
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('marks a text as long as the 1,000,000-character cut leaves it as cut, and a shorter one not', async () => {
    const url = database.getConnectionUri();
    await migrateUpTo(url, '0057_plugin_job_retries');
    const owner = await addOwner(url);
    const bodies = [
      'a'.repeat(1_000_000),
      `${'a'.repeat(999_998)}😀`,
      'a'.repeat(999_999),
      'a'.repeat(999_000),
      '',
    ];
    const ids = await addDocuments(url, owner, bodies.length);
    for (const [index, body] of bodies.entries()) {
      await queryTestDatabase(
        url,
        `insert into document_version_texts (version_id, source, organization_id, config, body, tsv)
         select id, 'file', organization_id, 'search_words', $2::text, to_tsvector('search_words', $2::text)
         from document_versions where document_id = $1`,
        [ids[index], body],
      );
    }

    api = await startApi(testApiEnv(url), { createApp: swapProviders() });
    const cookie = await signInAs(await api.getUrl(), owner.email, owner.password);
    const cuts: unknown[] = [];
    for (const id of ids) {
      const response = await fetch(`${await api.getUrl()}/api/v1/documents/${id}/text`, {
        headers: { cookie },
      });
      cuts.push(((await response.json()) as { cut?: unknown }).cut);
    }

    expect(cuts).toEqual([true, true, true, false, false]);
  });
});
