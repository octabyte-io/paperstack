import { randomInt } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, type SQL, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { positionOf, toPage } from '../api-pattern/list-page.js';
import { ProblemException } from '../api-pattern/problem.js';
import { changedValues } from '../audit/changed-values.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { inUse } from '../documents/document-in-use.js';
import {
  documents,
  documentTags,
  type TagColor,
  tagColors,
  tags,
} from '../database/schema/index.js';
import { violates } from '../database/violates.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import type { Sight } from '../sight/sight.js';
import { SightService } from '../sight/sight.service.js';
import {
  type CreateTagInput,
  type Tag,
  type TagListQuery,
  type TagPage,
  type TagSort,
  tagCursor,
  type UpdateTagInput,
} from './tags.schemas.js';
import { isTagId, tagNotFound } from './tag-not-found.js';

/** A tag as read from the database. */
interface TagRow {
  id: string;
  name: string;
  color: TagColor;
  documentCount: number;
  createdAt: Date;
}

const toTag = (row: TagRow): Tag => ({
  id: row.id,
  name: row.name,
  color: row.color,
  documentCount: row.documentCount,
  createdAt: row.createdAt.toISOString(),
});

/** The tag's name ignoring case: what makes two names the same, and the list's order. */
const lowerName = sql<string>`lower(${tags.name})`;

/**
 * Tags with how many documents in use that `sight` sees carry each, to narrow with `where`, and that
 * count. The counts come from one grouped pass over the organization's tagged documents, joined
 * onto the tags: far quicker than counting tag by tag once hidden folders are left out.
 */
function selectTags(db: NodePgDatabase, sight: Sight, organizationId: string) {
  const usage = db
    .select({
      tagId: documentTags.tagId,
      documentCount: sql<number>`count(*)::int`.as('document_count'),
    })
    .from(documentTags)
    .innerJoin(
      documents,
      and(
        eq(documents.id, documentTags.documentId),
        eq(documents.organizationId, organizationId),
        inUse(sight),
      ),
    )
    .groupBy(documentTags.tagId)
    .as('usage');
  const documentCount = sql<number>`coalesce(${usage.documentCount}, 0)`;
  const query = db
    .select({
      id: tags.id,
      name: tags.name,
      color: tags.color,
      documentCount,
      createdAt: tags.createdAt,
      // The name ignoring case: where a page in the name order ends.
      position: lowerName,
      createdPosition: positionOf(tags.createdAt),
    })
    .from(tags)
    .leftJoin(usage, eq(usage.tagId, tags.id))
    .$dynamic();
  return { query, documentCount };
}

/** A tag as the list reads it, with where a page ending on it ends in each order. */
interface TagListRow extends TagRow {
  position: string;
  createdPosition: string;
}

type TagCursor = NonNullable<TagListQuery['cursor']>;

/** Each order's own cursor. */
type TagCursors = { [Sort in TagSort]: Extract<TagCursor, { sort: Sort }> };

/** How the tag list sorts in one order; see {@link tagOrders}. */
type TagOrders = {
  [Sort in TagSort]: {
    order: SQL[];
    cursorAt: (row: TagListRow) => TagCursors[Sort];
    after: (cursor: TagCursors[Sort]) => SQL;
  };
};

/**
 * How the tag list sorts in each order (`order`, for `orderBy`), where a page ending on a row ends
 * (`cursorAt`), and the rows strictly past such a cursor, in its order (`after`), by the count
 * `documentCount` the list answers.
 */
const tagOrders = (documentCount: SQL<number>): TagOrders => ({
  name: {
    order: [asc(lowerName), asc(tags.id)],
    cursorAt: (row) => ({ sort: 'name', name: row.position, id: row.id }),
    after: (cursor) => sql`(${lowerName}, ${tags.id}) > (${cursor.name}, ${cursor.id}::uuid)`,
  },
  most_used: {
    order: [desc(documentCount), desc(tags.id)],
    cursorAt: (row) => ({ sort: 'most_used', documentCount: row.documentCount, id: row.id }),
    after: (cursor) =>
      sql`(${documentCount}, ${tags.id}) < (${cursor.documentCount}, ${cursor.id}::uuid)`,
  },
  newest: {
    order: [desc(tags.createdAt), desc(tags.id)],
    cursorAt: (row) => ({ sort: 'newest', createdAt: row.createdPosition, id: row.id }),
    after: (cursor) =>
      sql`(${tags.createdAt}, ${tags.id}) < (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`,
  },
});

/** The rows strictly past `cursor`, in the cursor's own order (the query lets no other through). */
const afterCursor = <Sort extends TagSort>(
  orders: TagOrders,
  cursor: TagCursors[Sort] & { sort: Sort },
): SQL => orders[cursor.sort].after(cursor);

/** The `409` for a name another tag has: carrying that tag, unless it went away before it was read. */
const tagNameTaken = (name: string, existing: Tag | undefined) =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'tag_name_taken',
    `A tag named '${existing?.name ?? name}' already exists.`,
    { members: existing && { tag: existing } },
  );

/** One of the 12 colors, picked at random. */
const randomColor = (): TagColor => tagColors[randomInt(tagColors.length)] ?? 'gray';

/**
 * The organization's shared tags. One tag per name ignoring case is the database's to decide (its
 * unique index), so two people creating "Invoice" at once can never both succeed.
 */
@Injectable()
export class TagsService {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly audit: AuditRecorder,
    private readonly sight: SightService,
  ) {}

  /**
   * One page of the organization's tags in the order `sort` asks for (by name ignoring case, most
   * used, or newest), ties by `id`, only those whose name contains `q` ignoring case when given,
   * and only the one named `name` ignoring case when given. Every tag is listed for everyone, each
   * counting only the documents the person can see. Reads one row more than asked to learn
   * whether a next page exists.
   */
  async list(signedIn: SignedInContext, query: TagListQuery): Promise<TagPage> {
    const { organizationId } = signedIn.membership;
    const { q, name, sort, cursor, limit } = query;
    const selected = selectTags(this.database.db, await this.sight.of(signedIn), organizationId);
    const orders = tagOrders(selected.documentCount);
    const { order, cursorAt } = orders[sort];
    const rows = await selected.query
      .where(
        and(
          eq(tags.organizationId, organizationId),
          q ? sql`strpos(${lowerName}, lower(${q})) > 0` : undefined,
          name ? eq(lowerName, sql`lower(${name})`) : undefined,
          cursor && afterCursor(orders, cursor),
        ),
      )
      .orderBy(...order)
      .limit(limit + 1);
    return toPage(rows, limit, toTag, (last) => tagCursor.encode(cursorAt(last)));
  }

  /**
   * Creates a tag in the caller's organization, with a random color unless one is given, recording
   * `tag.created`. A name another tag already has, ignoring case, answers `409 tag_name_taken`
   * carrying that tag.
   */
  async create(signedIn: SignedInContext, input: CreateTagInput): Promise<Tag> {
    const insert = () =>
      this.database.db.transaction(async (tx) => {
        const [created] = await tx
          .insert(tags)
          .values({
            organizationId: signedIn.membership.organizationId,
            name: input.name,
            color: input.color ?? randomColor(),
            createdBy: signedIn.user.id,
          })
          .onConflictDoNothing()
          .returning({
            id: tags.id,
            name: tags.name,
            color: tags.color,
            createdAt: tags.createdAt,
          });
        if (!created) return undefined;
        await this.audit.record(tx, signedIn, {
          activity: 'tag.created',
          subject: { kind: 'tag', id: created.id, name: created.name },
          details: { color: created.color },
          event: {},
        });
        return toTag({ ...created, documentCount: 0 });
      });
    return this.claimingName(signedIn, input.name, insert);
  }

  /**
   * Renames and/or recolors one of the organization's tags, changing it on every document at once,
   * and answers it. A real change records `tag.edited` with each changed value's `from` and `to`;
   * one that changes nothing records nothing. Renaming onto a name another tag has, ignoring case,
   * answers `409 tag_name_taken` carrying that tag; changing only the case of its own name is fine.
   * A malformed id, an unknown one and another organization's tag answer `404 tag_not_found`.
   */
  async update(signedIn: SignedInContext, id: string, change: UpdateTagInput): Promise<Tag> {
    const { organizationId } = signedIn.membership;
    if (!isTagId(id)) throw tagNotFound();
    const ours = and(eq(tags.id, id), eq(tags.organizationId, organizationId));
    const write = () =>
      this.database.db
        .transaction(async (tx) => {
          const [before] = await tx
            .select({ name: tags.name, color: tags.color })
            .from(tags)
            .where(ours)
            .for('update');
          if (!before) return;
          const changed = changedValues(before, change);
          if (Object.keys(changed).length === 0) return;
          await tx
            .update(tags)
            .set({ ...change, updatedAt: this.clock.now() })
            .where(ours);
          await this.audit.record(tx, signedIn, {
            activity: 'tag.edited',
            subject: { kind: 'tag', id, name: change.name ?? before.name },
            details: changed,
            event: { changes: changed },
          });
        })
        .then(
          () => true,
          (error: unknown) => {
            if (violates(error, 'tags_organization_name_unique')) return undefined;
            throw error;
          },
        );
    if (change.name !== undefined) await this.claimingName(signedIn, change.name, write);
    else await write();
    const { query } = selectTags(this.database.db, await this.sight.of(signedIn), organizationId);
    const [tag] = await query.where(ours);
    if (!tag) throw tagNotFound();
    return toTag(tag);
  }

  /**
   * Deletes one of the organization's tags, recording `tag.deleted`; the database cascade takes it
   * off every document. A tag add holding the tag row locks this out until it ends, so the last to
   * finish wins.
   */
  async delete(signedIn: SignedInContext, id: string): Promise<void> {
    if (!isTagId(id)) throw tagNotFound();
    await this.database.db.transaction(async (tx) => {
      const [deleted] = await tx
        .delete(tags)
        .where(and(eq(tags.id, id), eq(tags.organizationId, signedIn.membership.organizationId)))
        .returning({ name: tags.name, color: tags.color });
      if (!deleted) throw tagNotFound();
      await this.audit.record(tx, signedIn, {
        activity: 'tag.deleted',
        subject: { kind: 'tag', id, name: deleted.name },
        details: { color: deleted.color },
        event: {},
      });
    });
  }

  /**
   * Runs `write`, which answers `undefined` when another tag has `name` ignoring case, and answers
   * what it wrote. A taken name answers `409 tag_name_taken` carrying that tag. When that tag was
   * renamed or deleted before it could be read, the name may be free now, so `write` runs once
   * more; losing again answers the `409` all the same.
   */
  private async claimingName<Written>(
    signedIn: SignedInContext,
    name: string,
    write: () => Promise<Written | undefined>,
  ): Promise<Written> {
    const first = await write();
    if (first !== undefined) return first;
    const existing = await this.named(signedIn, name);
    if (existing) throw tagNameTaken(name, existing);
    const second = await write();
    if (second !== undefined) return second;
    throw tagNameTaken(name, await this.named(signedIn, name));
  }

  /**
   * The organization's tag named `name` ignoring case, if there is one, counting the documents
   * `signedIn` can see.
   */
  private async named(signedIn: SignedInContext, name: string): Promise<Tag | undefined> {
    const { organizationId } = signedIn.membership;
    const { query } = selectTags(this.database.db, await this.sight.of(signedIn), organizationId);
    const [tag] = await query.where(
      and(eq(tags.organizationId, organizationId), eq(lowerName, sql`lower(${name})`)),
    );
    return tag && toTag(tag);
  }
}
