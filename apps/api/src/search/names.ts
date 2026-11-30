import type { SearchField, SearchNames } from '@paperstack/document-rules';
import { and, asc, eq, type SQL, sql, type SQLWrapper } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { fieldOptions, fields, memberships, tags, users } from '../database/schema/index.js';

// Looking up the names typed in search words (tags, fields, options, people) in the caller's
// organization, from the database: what the shared document rules read search words with.

/** `column` holds `name`, ignoring case. */
const named = (column: SQLWrapper, name: string): SQL => sql`lower(${column}) = lower(${name})`;

/** A name as names are stored: spaces trimmed and squeezed. */
const asStored = (name: string) => name.trim().replace(/\s+/gu, ' ');

/** The names the rows of `query` hold. */
const namesOf = async (query: PromiseLike<{ name: string }[]>) =>
  (await query).map(({ name }) => name);

/** The lookups of search words in organization `organizationId`, through `database`. */
export function searchNamesOf(database: Database, organizationId: string): SearchNames {
  const { db } = database;
  const ofOrganization = eq(memberships.organizationId, organizationId);
  return {
    async tagNamed(name) {
      const [tag] = await db
        .select({ id: tags.id, name: tags.name })
        .from(tags)
        .where(and(eq(tags.organizationId, organizationId), named(tags.name, name)));
      return tag;
    },
    tagNames: () =>
      namesOf(
        db.select({ name: tags.name }).from(tags).where(eq(tags.organizationId, organizationId)),
      ),
    async fieldNamed(name): Promise<SearchField | undefined> {
      const [field] = await db
        .select({ id: fields.id, name: fields.name, type: fields.type })
        .from(fields)
        .where(and(eq(fields.organizationId, organizationId), named(fields.name, asStored(name))));
      return field;
    },
    fieldNames: () =>
      namesOf(
        db
          .select({ name: fields.name })
          .from(fields)
          .where(eq(fields.organizationId, organizationId)),
      ),
    async optionNamed(fieldId, name) {
      const [option] = await db
        .select({ id: fieldOptions.id, name: fieldOptions.name })
        .from(fieldOptions)
        .where(and(eq(fieldOptions.fieldId, fieldId), named(fieldOptions.name, asStored(name))));
      return option;
    },
    optionNames: (fieldId) =>
      namesOf(
        db
          .select({ name: fieldOptions.name })
          .from(fieldOptions)
          .where(eq(fieldOptions.fieldId, fieldId))
          .orderBy(asc(fieldOptions.position), asc(fieldOptions.id)),
      ),
    usersMatching: (by, most) =>
      db
        .select({ id: users.id, name: users.name, email: users.email })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(
          and(
            ofOrganization,
            'id' in by
              ? eq(users.id, by.id)
              : 'email' in by
                ? sql`lower(${users.email}) = lower(${by.email})`
                : sql`lower(${users.name}) = lower(${by.name})`,
          ),
        )
        .orderBy(asc(sql`lower(${users.email})`))
        .limit(most),
    userNames: (of) =>
      namesOf(
        db
          .select({ name: of === 'email' ? users.email : users.name })
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(ofOrganization),
      ),
  };
}
