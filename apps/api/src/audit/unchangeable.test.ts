import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { emptyAuditLogSql } from '../testing/audit.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { addOwner } from '../testing/users.js';

// Plain SQL straight against a migrated test database: the database itself refuses to change or
// remove audit entries, whoever asks.
describe('audit entries in the database', () => {
  let database: TestDatabase;
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);
  const refused = /Audit entries can't be changed or removed/;

  beforeAll(async () => {
    database = await startTestDatabase();
    const owner = await addOwner(database.getConnectionUri());
    await sql(
      `insert into audit_entries (organization_id, activity, doer_kind, subject_kind, subject_id, subject_name)
       values ('${owner.organizationId}', 'tag.created', 'system', 'tag', 'x', 'Invoice')`,
    );
  });

  afterAll(async () => {
    await database.stop();
  });

  const remaining = async () => (await sql('select subject_name from audit_entries')).length;

  beforeEach(async () => {
    expect(await remaining()).toBe(1);
  });

  it('refuses UPDATE', async () => {
    await expect(sql(`update audit_entries set subject_name = 'Receipt'`)).rejects.toThrow(refused);
    expect(await sql('select subject_name from audit_entries')).toEqual([
      { subject_name: 'Invoice' },
    ]);
  });

  it('refuses DELETE', async () => {
    await expect(sql('delete from audit_entries')).rejects.toThrow(refused);
  });

  it('refuses TRUNCATE, even with the cleanup setting on', async () => {
    await expect(sql('truncate audit_entries')).rejects.toThrow(refused);
    await expect(
      sql(`begin; set local paperstack.audit_cleanup = 'on'; truncate audit_entries; commit;`),
    ).rejects.toThrow(refused);
  });

  it('refuses UPDATE with the cleanup setting on', async () => {
    await expect(
      sql(
        `begin; set local paperstack.audit_cleanup = 'on'; update audit_entries set ip = '1.2.3.4'; commit;`,
      ),
    ).rejects.toThrow(refused);
  });

  it('refuses truncating the organizations the entries belong to', async () => {
    await expect(sql('truncate organizations cascade')).rejects.toThrow(refused);
  });

  it('lets a DELETE through only inside the transaction that turned the cleanup setting on', async () => {
    // One connection for both transactions, so a setting left from the first would show.
    await expect(
      sql(`begin; set local paperstack.audit_cleanup = 'on'; commit; delete from audit_entries;`),
    ).rejects.toThrow(refused);
    expect(await remaining()).toBe(1);

    await sql(emptyAuditLogSql);

    expect(await remaining()).toBe(0);
  });
});
