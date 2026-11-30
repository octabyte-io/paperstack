import { z } from 'zod';
import { ExactTime, listCursor, PageLimit } from '../api-pattern/list-page.js';
import { tagColors, tagNameMaxLength } from '../database/schema/index.js';
import { atMost, squeezed } from '../api-pattern/text-length.js';

/** One of the 12 tag colors, by name. */
export const TagColor = z.enum(tagColors);

/** A tag the whole organization shares, with how many documents in use carry it. */
export const Tag = z
  .object({
    id: z.uuid(),
    name: z.string(),
    color: TagColor,
    /** Documents carrying the tag, leaving out those in the trash. */
    documentCount: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Tag' });

export type Tag = z.infer<typeof Tag>;

/** One page of the organization's tags, in the order asked for; `nextCursor` is `null` on the last page. */
export const TagPage = z
  .object({
    items: z.array(Tag),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: 'TagPage' });

export type TagPage = z.infer<typeof TagPage>;

/** A tag name: spaces trimmed and squeezed, then 1 to 50 characters. */
const TagName = squeezed
  .pipe(z.string().min(1, "Tag name can't be empty."))
  .pipe(atMost(tagNameMaxLength));

/** A new tag: its name, and its color (a random one of the 12 when left out). */
export const CreateTagInput = z.strictObject({
  name: TagName,
  color: TagColor.optional(),
});

export type CreateTagInput = z.infer<typeof CreateTagInput>;

/** A change to a tag: only the fields that change, its name and/or its color. */
export const UpdateTagInput = z.strictObject({
  name: TagName.optional(),
  color: TagColor.optional(),
});

export type UpdateTagInput = z.infer<typeof UpdateTagInput>;

/**
 * The orders the tag list comes in: by name ignoring case (`name`, the default), most used first
 * (`most_used`, highest `documentCount` first) and newest first (`newest`, by creation). Ties go by
 * `id`: lowest first by name, highest first in the other two.
 */
const tagSorts = ['name', 'most_used', 'newest'] as const;

export type TagSort = (typeof tagSorts)[number];

/**
 * Where a page of the tag list ends, and in which order: the last row's name in lower case, its
 * document count, or its exact creation time, with its `id`. A cursor only goes on in its own order.
 */
export const tagCursor = listCursor(
  z.discriminatedUnion('sort', [
    z.strictObject({ sort: z.literal('name'), name: z.string(), id: z.uuid() }),
    z.strictObject({
      sort: z.literal('most_used'),
      documentCount: z.number().int().nonnegative(),
      id: z.uuid(),
    }),
    z.strictObject({ sort: z.literal('newest'), createdAt: ExactTime, id: z.uuid() }),
  ]),
);

/**
 * The tag list's query: the text names must contain ignoring case (`q`; blank lists every tag), the
 * exact name ignoring case (`name`, to learn whether a tag has it), the order (`sort`), where to go
 * on from (`cursor`, from the previous page in the same order) and how many rows to send.
 */
export const TagListQuery = z
  .strictObject({
    q: squeezed.pipe(atMost(tagNameMaxLength)).optional(),
    name: squeezed.pipe(atMost(tagNameMaxLength)).optional(),
    sort: z.enum(tagSorts).default('name'),
    cursor: tagCursor.Cursor.optional(),
    limit: PageLimit,
  })
  .refine((query) => !query.cursor || query.cursor.sort === query.sort, {
    path: ['cursor'],
    message: 'Is a cursor from another sort.',
  });

export type TagListQuery = z.infer<typeof TagListQuery>;
