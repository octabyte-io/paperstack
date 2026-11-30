// Type tests: `ctx.db` as a plugin that keeps data writes with it.
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { describe, expectTypeOf, it } from 'vitest';

import type { PluginContext } from '../index.js';
import { organizationId } from './index.js';

const notes = pgTable('notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: organizationId(),
  body: text('body').notNull(),
});

describe('ctx.db', () => {
  it('is a Drizzle handle for node-postgres once the /data entry is imported', () => {
    expectTypeOf<PluginContext['db']>().toExtend<NodePgDatabase>();
  });

  it('inserts and selects rows without naming the organization, and runs raw SQL', () => {
    const write = (ctx: PluginContext) => ctx.db.insert(notes).values({ body: 'Hello' });
    const read = (ctx: PluginContext) => ctx.db.select({ body: notes.body }).from(notes);
    const count = (ctx: PluginContext) => ctx.db.execute(sql`select count(*) from notes`);

    expectTypeOf(read).returns.resolves.toEqualTypeOf<{ body: string }[]>();
    expectTypeOf(write).returns.toHaveProperty('then');
    expectTypeOf(count).returns.toHaveProperty('then');
  });
});
