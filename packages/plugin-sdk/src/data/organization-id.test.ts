import { is, SQL } from 'drizzle-orm';
import { getTableConfig, PgDialect, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { organizationId } from './organization-id.js';

const notes = pgTable('notes', {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: organizationId(),
  body: text().notNull(),
});

function organizationColumn() {
  const column = getTableConfig(notes).columns.find(({ name }) => name === 'organization_id');
  if (column === undefined) throw new Error('The table has no organization_id column');
  return column;
}

describe('the organization column helper', () => {
  it('declares a required uuid column named organization_id', () => {
    expect(organizationColumn().getSQLType()).toBe('uuid');
    expect(organizationColumn().notNull).toBe(true);
  });

  it('fills it from the organization set for the transaction, an empty setting meaning none', () => {
    const { default: fill } = organizationColumn();
    if (!is(fill, SQL)) throw new Error('The column has no SQL default');

    expect(new PgDialect().sqlToQuery(fill).sql).toBe(
      "nullif(current_setting('paperstack.organization_id', true), '')::uuid",
    );
  });
});
