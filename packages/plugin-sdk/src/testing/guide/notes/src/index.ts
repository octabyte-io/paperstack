// Notes, the Developer guide's plugin with plugin data ("How a plugin works" and "Testing your
// plugin"): it notes each new document's file name in its own table.
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';

import { organizationId } from '../../../../data/index.js';
import { definePlugin } from '../../../../index.js';

export const notes = pgTable('notes', {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: organizationId(),
  text: text().notNull(),
});

export default definePlugin({
  events: {
    'document.created': async (event, ctx) => {
      const document = await ctx.api.documents.get({ path: { id: event.subject.id } });
      await ctx.db.insert(notes).values({ text: `Got ${document.fileName}` });
    },
  },
});
