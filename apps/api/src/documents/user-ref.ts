import { sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { documents, memberships } from '../database/schema/index.js';
import { z } from 'zod';

/** A user as a document or the trash names them: who uploaded, last changed or deleted it. */
export const UserRef = z
  .object({
    id: z.uuid(),
    name: z.string(),
    /** Whether their membership in the document's organization is deactivated, read live. */
    deactivated: z.boolean(),
  })
  .meta({ id: 'UserRef' });

export type UserRef = z.infer<typeof UserRef>;

/**
 * The columns that select a user a document names (`user`, the users table or an alias of it)
 * as a `UserRef`: deactivated when their membership in the document's organization is, read live
 * so deactivating or reactivating never touches the document.
 */
export const userRefOf = <Id extends PgColumn, Name extends PgColumn>(user: {
  id: Id;
  name: Name;
}) => ({
  id: user.id,
  name: user.name,
  deactivated: sql<boolean>`exists (
    select 1 from ${memberships}
    where ${memberships.userId} = ${user.id}
      and ${memberships.organizationId} = ${documents.organizationId}
      and ${memberships.deactivatedAt} is not null)`,
});

/** A `UserRef` as answers carry it, with nothing else the row held. */
export const toUserRef = ({ id, name, deactivated }: UserRef): UserRef => ({
  id,
  name,
  deactivated,
});
