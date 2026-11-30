import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FailingRecorder } from '../testing/audit.js';
import { addDocuments } from '../testing/documents.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson } from '../testing/users.js';

// No entry, no change: when an audit entry can't be saved, the change it records doesn't happen.
describe('a change whose audit entry cannot be saved', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    harness = await startUploadHarness({ recorder: new FailingRecorder(), logger });
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('answers 500 to renaming a tag and leaves its name, with the real error in the api log only', async () => {
    const [tag] = await harness.sql(
      `insert into tags (organization_id, name, color, created_by) values ($1, 'Invoice', 'blue', $2)
       returning id::text`,
      [harness.owner.organizationId, harness.owner.userId],
    );

    const response = await fetch(`${harness.url}/api/v1/tags/${String(tag?.id)}`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Receipt' }),
    });
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(JSON.parse(text)).toMatchObject({ code: 'internal_error' });
    expect(text).not.toContain('disk full');
    expect(await harness.sql('select name from tags')).toEqual([{ name: 'Invoice' }]);
    expect(logger.at('error').join('\n')).toContain('disk full');
  });

  it('answers 500 to creating a tag and to deleting one, and neither happens', async () => {
    const create = await fetch(`${harness.url}/api/v1/tags`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Paid' }),
    });
    const [tag] = await harness.sql('select id::text from tags');
    const remove = await fetch(`${harness.url}/api/v1/tags/${String(tag?.id)}`, {
      method: 'DELETE',
      headers: { cookie: harness.cookie },
    });

    expect([create.status, remove.status]).toEqual([500, 500]);
    expect(await harness.sql('select name from tags')).toEqual([{ name: 'Invoice' }]);
  });

  it('answers 500 to a download and to a version download, sending no file bytes', async () => {
    const bytes = realPdf(50_000);
    const [document] = await harness.sql(
      `insert into documents (organization_id, title, file_name, created_by, updated_by)
       values ($1, 'Lease', 'Lease.pdf', $2, $2) returning id::text`,
      [harness.owner.organizationId, harness.owner.userId],
    );
    const id = String(document?.id);
    const key = `${harness.owner.organizationId}/lease`;
    await mkdir(dirname(join(harness.storageFolder, key)), { recursive: true });
    await writeFile(join(harness.storageFolder, key), bytes);
    await harness.sql(
      `insert into document_versions (document_id, organization_id, version_number, file_name,
                                      storage_key, mime_type, size_bytes, sha256, created_by)
       values ($1, $2, 1, 'Lease.pdf', $3, 'application/pdf', $4, $5, $6)`,
      [id, harness.owner.organizationId, key, bytes.length, 'a'.repeat(64), harness.owner.userId],
    );

    for (const path of ['download', 'versions/1/download']) {
      const response = await fetch(`${harness.url}/api/v1/documents/${id}/${path}`, {
        headers: { cookie: harness.cookie },
      });
      const text = await response.text();

      expect(response.status).toBe(500);
      expect(response.headers.get('content-disposition')).toBeNull();
      expect(JSON.parse(text)).toMatchObject({ code: 'internal_error' });
      expect(text).not.toContain('%PDF');
    }
  });

  it('answers 500 to deleting a folder holding documents, and keeps the folder and its documents', async () => {
    const [folder] = await harness.sql(
      `insert into folders (organization_id, name, created_by) values ($1, 'Old', $2)
       returning id::text`,
      [harness.owner.organizationId, harness.owner.userId],
    );
    const id = String(folder?.id);
    const ids = await addDocuments(harness.databaseUrl, harness.owner, 3);
    await harness.sql('update documents set folder_id = $1 where id = any($2::uuid[])', [id, ids]);

    const response = await fetch(`${harness.url}/api/v1/folders/${id}`, {
      method: 'DELETE',
      headers: { cookie: harness.cookie },
    });

    expect(response.status).toBe(500);
    expect(await harness.sql('select name from folders where id = $1', [id])).toEqual([
      { name: 'Old' },
    ]);
    expect(
      await harness.sql(
        'select id::text from documents where folder_id = $1 and deleted_at is null order by id',
        [id],
      ),
    ).toEqual([...ids].sort().map((documentId) => ({ id: documentId })));
  });

  it('answers 500 to limiting a folder, naming someone on it, changing their level and taking them off, and nothing changes', async () => {
    const [folder] = await harness.sql(
      `insert into folders (organization_id, name, created_by) values ($1, 'HR', $2)
       returning id::text`,
      [harness.owner.organizationId, harness.owner.userId],
    );
    const [named] = await harness.sql(
      `insert into folders (organization_id, name, limited, created_by) values ($1, 'Board', true, $2)
       returning id::text`,
      [harness.owner.organizationId, harness.owner.userId],
    );
    const member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    await harness.sql(
      `insert into folder_people (folder_id, membership_id, level) values ($1, $2, 'delete')`,
      [named?.id, member.membershipId],
    );
    const accessNow = () =>
      harness.sql(`select f.name, f.limited, p.membership_id::text, p.level from folders f
                   left join folder_people p on p.folder_id = f.id order by f.name`);
    const other = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      email: 'other@example.com',
    });
    const before = await accessNow();
    const access = (id: unknown) => `${harness.url}/api/v1/folders/${String(id)}/access`;
    const send = (url: string, method: string, body?: object) =>
      fetch(url, {
        method,
        headers: { cookie: harness.cookie, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      });

    const answers = [
      await send(`${access(folder?.id)}/limited`, 'PUT', { limited: true }),
      await send(`${access(named?.id)}/people/${other.userId}`, 'PUT', { level: 'delete' }),
      await send(`${access(named?.id)}/people/${member.userId}`, 'PUT', { level: 'view' }),
      await send(`${access(named?.id)}/people/${member.userId}`, 'DELETE'),
    ];

    expect(answers.map(({ status }) => status)).toEqual([500, 500, 500, 500]);
    expect(await accessNow()).toEqual(before);
  });

  it('answers 500 to limiting a document, following its folder again and changing its people, and nothing changes', async () => {
    const document = async (title: string, limited: boolean) => {
      const [made] = await harness.sql(
        `insert into documents (organization_id, title, file_name, limited, created_by, updated_by)
         values ($1, $3, 'file.pdf', $4, $2, $2) returning id::text`,
        [harness.owner.organizationId, harness.owner.userId, title, limited],
      );
      return String(made?.id);
    };
    const lease = await document('Lease', false);
    const salary = await document('Salary', true);
    const member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      email: 'sara@example.com',
    });
    const other = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      email: 'omar@example.com',
    });
    await harness.sql(
      `insert into document_people (document_id, membership_id, level) values ($1, $2, 'view')`,
      [salary, member.membershipId],
    );
    const accessNow = () =>
      harness.sql(`select d.title, d.limited, p.membership_id::text, p.level from documents d
                   left join document_people p on p.document_id = d.id order by d.title`);
    const before = await accessNow();
    const access = (id: string) => `${harness.url}/api/v1/documents/${id}/access`;
    const send = (url: string, method: string, body?: object) =>
      fetch(url, {
        method,
        headers: { cookie: harness.cookie, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      });

    const answers = [
      await send(`${access(lease)}/limited`, 'PUT', {
        limited: true,
        people: [{ userId: other.userId, level: 'view' }],
      }),
      await send(`${access(salary)}/limited`, 'PUT', { limited: false }),
      await send(`${access(salary)}/people/${other.userId}`, 'PUT', { level: 'view' }),
      await send(`${access(salary)}/people/${member.userId}`, 'PUT', { level: 'edit' }),
      await send(`${access(salary)}/people/${member.userId}`, 'DELETE'),
    ];

    expect(answers.map(({ status }) => status)).toEqual([500, 500, 500, 500, 500]);
    expect(await accessNow()).toEqual(before);
  });

  it('answers 500 to changing the Default level, and it stays', async () => {
    const defaultLevel = () => harness.sql('select default_level from organizations');
    const before = await defaultLevel();

    const response = await fetch(`${harness.url}/api/v1/organization`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ defaultLevel: 'view' }),
    });

    expect(response.status).toBe(500);
    expect(await defaultLevel()).toEqual(before);
    expect(before).toEqual([{ default_level: 'delete' }]);
  });
});
