import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import {
  queryTestDatabase,
  startEmptyTestDatabase,
  type TestDatabase,
} from '../testing/postgres.js';
import { addDocuments } from '../testing/documents.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { addOwner, addPerson } from '../testing/users.js';

// No endpoint writes these tables yet, so their rules are checked straight against the migrated database.
describe('the organizations, users and memberships tables after migrating', () => {
  let database: TestDatabase;
  let api: INestApplication;
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
    api = await startApi(testApiEnv(database.getConnectionUri()));
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  async function insertUser(email: string, name = 'Ann'): Promise<string> {
    const [row] = await sql(
      `insert into users (name, email) values ('${name}', '${email}') returning id::text`,
    );
    return String(row?.id);
  }

  async function insertOrganization(name = 'Acme'): Promise<string> {
    const [row] = await sql(
      `insert into organizations (name) values ('${name}') returning id::text`,
    );
    return String(row?.id);
  }

  it('gives new rows UUID v7 ids and creation and update times', async () => {
    const [row] = await sql(
      `insert into organizations (name) values ('Acme')
       returning uuid_extract_version(id) as version, created_at is not null and updated_at is not null as stamped`,
    );

    expect(row).toEqual({ version: 7, stamped: true });
  });

  it('keeps the email as typed but refuses a second user whose email differs only by case', async () => {
    await insertUser('Ann@Example.com');

    expect(await sql(`select email from users where lower(email) = 'ann@example.com'`)).toEqual([
      { email: 'Ann@Example.com' },
    ]);
    await expect(insertUser('ann@example.COM')).rejects.toThrow(/duplicate key/);
  });

  it('allows no password hash yet, and stores one as text', async () => {
    const [row] = await sql(
      `insert into users (name, email, password_hash) values ('Bo', 'bo@x.com', '$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA')
       returning password_hash`,
    );

    expect(row).toEqual({ password_hash: '$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA' });
  });

  it.each([
    ['an empty organization name', `insert into organizations (name) values ('')`],
    [
      'a 101-character organization name',
      `insert into organizations (name) values (repeat('a', 101))`,
    ],
    ['an empty user name', `insert into users (name, email) values ('', 'e1@x.com')`],
    [
      'a 101-character user name',
      `insert into users (name, email) values (repeat('a', 101), 'e2@x.com')`,
    ],
    [
      'a 255-character email',
      `insert into users (name, email) values ('Cy', repeat('a', 245) || '@x.com.org')`,
    ],
  ])('refuses %s', async (_, statement) => {
    await expect(sql(statement)).rejects.toThrow(/check constraint/);
  });

  it.each(['ab', 'a'.repeat(51), 'Acme', 'acme_docs', '-acme', 'acme-', 'acme--docs', ''])(
    'refuses the organization slug %j',
    async (slug) => {
      await expect(
        sql(`insert into organizations (name, slug) values ('Acme', '${slug}')`),
      ).rejects.toThrow(/check constraint/);
    },
  );

  it('accepts a slug of 3 to 50 characters with single dashes, once across the database', async () => {
    const add = (slug: string) =>
      sql(`insert into organizations (name, slug) values ('Acme', '${slug}')`);

    await expect(add('a-1')).resolves.toBeDefined();
    await expect(add(`${'b'.repeat(24)}-${'c'.repeat(25)}`)).resolves.toBeDefined();
    await expect(add('a-1')).rejects.toThrow(/duplicate key/);
  });

  it('accepts names of exactly 100 characters and an email of exactly 254', async () => {
    await expect(
      sql(`insert into organizations (name) values (repeat('a', 100))`),
    ).resolves.toBeDefined();
    await expect(
      sql(
        `insert into users (name, email) values (repeat('a', 100), repeat('b', 244) || '@x.com.org')`,
      ),
    ).resolves.toBeDefined();
  });

  it('links a user to an organization once, as owner, admin, member or viewer, and refuses any other role', async () => {
    const organizationId = await insertOrganization();
    const membership = async (role: string, email: string) =>
      sql(
        `insert into memberships (organization_id, user_id, role) values ('${organizationId}', '${await insertUser(email)}', '${role}')`,
      );

    await expect(membership('guest', 'gus@x.com')).rejects.toThrow(/check constraint/);
    for (const [role, email] of [
      ['owner', 'dee@x.com'],
      ['admin', 'abe@x.com'],
      ['member', 'fay@x.com'],
      ['viewer', 'vic@x.com'],
    ] as const) {
      await expect(membership(role, email)).resolves.toBeDefined();
    }
    const [dee] = await sql(`select id::text from users where email = 'dee@x.com'`);
    await expect(
      sql(
        `insert into memberships (organization_id, user_id, role) values ('${organizationId}', '${String(dee?.id)}', 'member')`,
      ),
    ).rejects.toThrow(/duplicate key/);
  });

  it('allows only one owner membership per organization', async () => {
    const acme = await insertOrganization('Acme');
    const globex = await insertOrganization('Globex');
    const owner = async (organizationId: string, email: string) =>
      sql(
        `insert into memberships (organization_id, user_id, role) values ('${organizationId}', '${await insertUser(email)}', 'owner')`,
      );

    await expect(owner(acme, 'olu@x.com')).resolves.toBeDefined();
    await expect(owner(globex, 'gia@x.com')).resolves.toBeDefined();
    await expect(owner(acme, 'oz@x.com')).rejects.toThrow(/duplicate key/);
  });

  it('starts a membership active, lets any role but the owner be deactivated, and refuses a deactivated owner', async () => {
    const organizationId = await insertOrganization();
    const insert = async (role: string, email: string) => {
      const [row] = await sql(
        `insert into memberships (organization_id, user_id, role) values ('${organizationId}', '${await insertUser(email)}', '${role}') returning id::text, deactivated_at`,
      );
      return row;
    };
    const owner = await insert('owner', 'oona@x.com');
    const admin = await insert('admin', 'ada@x.com');
    expect(owner?.deactivated_at).toBeNull();

    await expect(
      sql(
        `update memberships set deactivated_at = now() where id = '${String(admin?.id)}' returning id`,
      ),
    ).resolves.toHaveLength(1);
    await expect(
      sql(`update memberships set deactivated_at = now() where id = '${String(owner?.id)}'`),
    ).rejects.toThrow(/check constraint/);
    await expect(
      sql(`update memberships set role = 'owner' where id = '${String(admin?.id)}'`),
    ).rejects.toThrow(/check constraint/);
  });

  it('refuses a membership pointing at a missing user or organization, and blocks deleting a linked user', async () => {
    const organizationId = await insertOrganization();
    const userId = await insertUser('eve@x.com');
    const missing = '01900000-0000-7000-8000-000000000000';

    await expect(
      sql(
        `insert into memberships (organization_id, user_id, role) values ('${missing}', '${userId}', 'owner')`,
      ),
    ).rejects.toThrow(/foreign key/);
    await expect(
      sql(
        `insert into memberships (organization_id, user_id, role) values ('${organizationId}', '${missing}', 'owner')`,
      ),
    ).rejects.toThrow(/foreign key/);

    await sql(
      `insert into memberships (organization_id, user_id, role) values ('${organizationId}', '${userId}', 'owner')`,
    );
    await expect(sql(`delete from users where id = '${userId}'`)).rejects.toThrow(/foreign key/);
  });
});

// Deleting folders has no endpoint yet, so what the database does on delete is checked straight.
describe('the folders table after migrating', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  const sql = (statement: string, values?: unknown[]) =>
    queryTestDatabase(database.getConnectionUri(), statement, values);

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
    api = await startApi(testApiEnv(database.getConnectionUri()));
    owner = await addOwner(database.getConnectionUri());
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  async function insertFolder(name: string, parentId: string | null = null): Promise<string> {
    const [row] = await sql(
      `insert into folders (organization_id, parent_id, name, created_by)
       values ($1, $2, $3, $4) returning id::text`,
      [owner.organizationId, parentId, name, owner.userId],
    );
    return String(row?.id);
  }

  it('deletes the folders inside a deleted folder and moves its documents to no folder', async () => {
    const clients = await insertFolder('Clients');
    const acme = await insertFolder('Acme', clients);
    const [document] = await addDocuments(database.getConnectionUri(), owner, 1);
    await sql(`update documents set folder_id = $1 where id = $2`, [acme, document]);

    await sql(`delete from folders where id = $1`, [clients]);

    expect(
      await sql(`select id from folders where id = any($1::uuid[])`, [[clients, acme]]),
    ).toEqual([]);
    expect(await sql(`select folder_id from documents where id = $1`, [document])).toEqual([
      { folder_id: null },
    ]);
  });

  it('refuses a folder that is its own parent, and an empty or 256-character name', async () => {
    const taxes = await insertFolder('Taxes');

    await expect(sql(`update folders set parent_id = id where id = $1`, [taxes])).rejects.toThrow(
      /folders_not_own_parent/,
    );
    await expect(insertFolder('')).rejects.toThrow(/folders_name_length/);
    await expect(insertFolder('a'.repeat(256))).rejects.toThrow(/folders_name_length/);
  });

  it('lets two folders in one place have the same name, the api checking names among visible ones', async () => {
    const parent = await insertFolder('Projects');
    await insertFolder('Plans', parent);

    await expect(insertFolder('PLANS', parent)).resolves.toEqual(expect.any(String));
  });

  it('starts a folder open, and names each membership on it at most once with a known level', async () => {
    const hr = await insertFolder('HR');
    const name = (membershipId: string, level = 'delete') =>
      sql(`insert into folder_people (folder_id, membership_id, level) values ($1, $2, $3)`, [
        hr,
        membershipId,
        level,
      ]);

    expect(await sql(`select limited from folders where id = $1`, [hr])).toEqual([
      { limited: false },
    ]);
    await name(owner.membershipId);
    await expect(name(owner.membershipId)).rejects.toThrow(
      /folder_people_folder_id_membership_id_pk/,
    );
    await expect(name(owner.membershipId, 'own')).rejects.toThrow(/folder_people_level_known/);
  });

  it("clears a folder's people when it is deleted, or when their membership is", async () => {
    const hr = await insertFolder('HR');
    const board = await insertFolder('Board');
    const person = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');
    for (const [folder, membership] of [
      [hr, owner.membershipId],
      [board, owner.membershipId],
      [board, person.membershipId],
    ]) {
      await sql(
        `insert into folder_people (folder_id, membership_id, level) values ($1, $2, 'delete')`,
        [folder, membership],
      );
    }

    await sql(`delete from folders where id = $1`, [hr]);
    await sql(`delete from memberships where id = $1`, [person.membershipId]);

    expect(
      await sql(
        `select folder_id::text, membership_id::text from folder_people
         where folder_id = any($1::uuid[])`,
        [[hr, board]],
      ),
    ).toEqual([{ folder_id: board, membership_id: owner.membershipId }]);
  });

  it('starts a document following its folder, names each membership on it at most once with a known level, and clears its people when it or their membership is deleted', async () => {
    const [lease, deed] = await addDocuments(database.getConnectionUri(), owner, 2);
    const person = await addPerson(database.getConnectionUri(), owner.organizationId, 'member', {
      email: 'lena@example.com',
    });
    const name = (documentId: string | undefined, membershipId: string, level = 'view') =>
      sql(`insert into document_people (document_id, membership_id, level) values ($1, $2, $3)`, [
        documentId,
        membershipId,
        level,
      ]);

    expect(await sql(`select limited from documents where id = $1`, [lease])).toEqual([
      { limited: false },
    ]);
    await name(lease, owner.membershipId);
    await expect(name(lease, owner.membershipId)).rejects.toThrow(
      /document_people_document_id_membership_id_pk/,
    );
    await expect(name(lease, person.membershipId, 'own')).rejects.toThrow(
      /document_people_level_known/,
    );
    await name(deed, owner.membershipId);
    await name(deed, person.membershipId);

    await sql(`delete from document_versions where document_id = $1`, [lease]);
    await sql(`delete from documents where id = $1`, [lease]);
    await sql(`delete from memberships where id = $1`, [person.membershipId]);

    expect(await sql(`select document_id::text, membership_id::text from document_people`)).toEqual(
      [{ document_id: deed, membership_id: owner.membershipId }],
    );
  });
});
