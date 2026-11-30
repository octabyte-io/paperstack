// The organization's tags, as the real api answers them: listed in three orders with real cursors,
// created, renamed or recolored and deleted, one tag per name ignoring case.
import { tagNameMaxLength } from '@paperstack/limits';

import { type Answer, pageOf } from './answer.js';
import { resolved } from './public-file.js';
import { Refusal, validationFailed } from './refusal.js';
import { documentsInUse } from './seen.js';
import { type Sight, sightOf } from './sight.js';
import { isId, listCursor, type StoredTag, type World } from './world.js';

/** The 12 tag colors, as the public file lists them. */
const colors = (
  resolved({ $ref: '#/components/schemas/Tag' }).properties?.color?.enum ?? []
).filter((color) => typeof color === 'string');

/** Spaces trimmed and every run of them squeezed to one, as tag names are read. */
const squeezed = (text: string) => text.replace(/\s+/gu, ' ').trim();

const lower = (tag: StoredTag) => tag.name.toLowerCase();

/** How many documents in use that `sight` sees carry `tag`. */
const countOf = (world: World, sight: Sight, tag: StoredTag) =>
  documentsInUse(world, sight).filter((document) => document.tagIds.has(tag.id)).length;

/** A tag as answers give it to the caller with `sight`. */
const tagAnswer = (world: World, sight: Sight, tag: StoredTag) => ({
  id: tag.id,
  name: tag.name,
  color: tag.color,
  documentCount: countOf(world, sight, tag),
  createdAt: tag.createdAt.shown,
});

const tagNotFound = () =>
  new Refusal('tag_not_found', 'This tag does not exist or you cannot see it.');

/** The tag `id` names, or `404 tag_not_found` for a malformed, unknown or another organization's id. */
export function tagOf(world: World, id: string): StoredTag {
  const tag = isId(id) ? world.tags.get(id.toLowerCase()) : undefined;
  if (!tag) throw tagNotFound();
  return tag;
}

/** A tag name as sent, read as the api reads it; `400 validation_failed` on `name` when it can't be one. */
function tagName(sent: string): string {
  const name = squeezed(sent);
  const message =
    name === ''
      ? "Tag name can't be empty."
      : Array.from(name).length > tagNameMaxLength
        ? `Must be at most ${String(tagNameMaxLength)} characters.`
        : undefined;
  if (message) throw validationFailed([{ field: 'name', message }]);
  return name;
}

/** `409 tag_name_taken` when a tag other than `except` has `name` ignoring case, carrying it. */
function claimName(world: World, sight: Sight, name: string, except?: StoredTag): void {
  const taken = [...world.tags.values()].find(
    (tag) => tag !== except && lower(tag) === name.toLowerCase(),
  );
  if (taken) {
    throw new Refusal('tag_name_taken', `A tag named '${taken.name}' already exists.`, {
      tag: tagAnswer(world, sight, taken),
    });
  }
}

type Sort = 'name' | 'most_used' | 'newest';

/** Where a page of the tag list ends, in its own order. */
type TagPosition =
  | { sort: 'name'; name: string; id: string }
  | { sort: 'most_used'; documentCount: number; id: string }
  | { sort: 'newest'; createdAt: string; id: string };

const keysOf: Record<Sort, string> = {
  name: 'sort,name,id',
  most_used: 'sort,documentCount,id',
  newest: 'sort,createdAt,id',
};

const tagCursor = listCursor(
  (value): value is TagPosition =>
    typeof value === 'object' &&
    value !== null &&
    'sort' in value &&
    Object.keys(value).join(',') === keysOf[value.sort as Sort],
);

/** Where a tag stands in an order: its own value there, then its id for ties. */
interface Key {
  readonly first: string | number;
  readonly id: string;
}

/** By name A to Z; most used and newest highest first; ties by id the same way. */
const direction: Record<Sort, 1 | -1> = { name: 1, most_used: -1, newest: -1 };

const keyOf = (world: World, sight: Sight, sort: Sort, tag: StoredTag): Key => ({
  first:
    sort === 'name'
      ? lower(tag)
      : sort === 'most_used'
        ? countOf(world, sight, tag)
        : tag.createdAt.exact,
  id: tag.id,
});

const keyAt = (position: TagPosition): Key => ({
  first:
    position.sort === 'name'
      ? position.name
      : position.sort === 'most_used'
        ? position.documentCount
        : position.createdAt,
  id: position.id,
});

const order = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0);

const compareIn = (sort: Sort) => (a: Key, b: Key) =>
  direction[sort] * (order(a.first, b.first) || order(a.id, b.id));

const cursorAt = (sort: Sort, { first, id }: Key): string =>
  tagCursor.encode(
    sort === 'name'
      ? { sort, name: String(first), id }
      : sort === 'most_used'
        ? { sort, documentCount: Number(first), id }
        : { sort, createdAt: String(first), id },
  );

const listTags: Answer = ({ world, caller, query }) => {
  const sight = sightOf(world, caller);
  const sort = query.sort as Sort;
  const sent = typeof query.cursor === 'string' ? query.cursor : undefined;
  const cursor = sent === undefined ? undefined : tagCursor.read(sent);
  if (sent !== undefined && !cursor) {
    throw validationFailed([{ field: 'cursor', message: 'Is not a cursor this list gave out.' }]);
  }
  if (cursor && cursor.sort !== sort) {
    throw validationFailed([{ field: 'cursor', message: 'Is a cursor from another sort.' }]);
  }
  const q = typeof query.q === 'string' ? squeezed(query.q).toLowerCase() : '';
  const name = typeof query.name === 'string' ? squeezed(query.name).toLowerCase() : '';
  const rows = [...world.tags.values()]
    .filter((tag) => lower(tag).includes(q) && (name === '' || lower(tag) === name))
    .map((tag) => ({ tag, key: keyOf(world, sight, sort, tag) }))
    .filter((row) => !cursor || compareIn(sort)(row.key, keyAt(cursor)) > 0)
    .toSorted((a, b) => compareIn(sort)(a.key, b.key));
  return {
    status: 200,
    body: pageOf(
      rows,
      query.limit as number,
      (row) => tagAnswer(world, sight, row.tag),
      (last) => cursorAt(sort, last.key),
    ),
  };
};

interface TagInput {
  readonly name?: string;
  readonly color?: string;
}

const createTag: Answer = ({ world, caller, body }) => {
  const input = body as TagInput;
  const sight = sightOf(world, caller);
  const name = tagName(input.name ?? '');
  claimName(world, sight, name);
  const tag: StoredTag = {
    id: crypto.randomUUID(),
    name,
    color: input.color ?? colors[Math.floor(Math.random() * colors.length)] ?? 'gray',
    createdAt: world.now(),
  };
  world.tags.set(tag.id, tag);
  world.send(caller, { name: 'tag.created', subject: { kind: 'tag', id: tag.id }, data: {} });
  return { status: 201, body: tagAnswer(world, sight, tag) };
};

const updateTag: Answer = ({ world, caller, path, body }) => {
  const input = body as TagInput;
  const name = input.name === undefined ? undefined : tagName(input.name);
  const sight = sightOf(world, caller);
  const tag = tagOf(world, path.id ?? '');
  if (name !== undefined) claimName(world, sight, name, tag);
  const changes = Object.fromEntries(
    (
      [
        ['name', name],
        ['color', input.color],
      ] as const
    )
      .filter(([key, to]) => to !== undefined && to !== tag[key])
      .map(([key, to]) => [key, { from: tag[key], to }]),
  );
  if (Object.keys(changes).length > 0) {
    tag.name = name ?? tag.name;
    tag.color = input.color ?? tag.color;
    world.send(caller, {
      name: 'tag.updated',
      subject: { kind: 'tag', id: tag.id },
      data: { changes },
    });
  }
  return { status: 200, body: tagAnswer(world, sight, tag) };
};

const deleteTag: Answer = ({ world, caller, path }) => {
  const tag = tagOf(world, path.id ?? '');
  world.tags.delete(tag.id);
  for (const document of world.documents.values()) document.tagIds.delete(tag.id);
  world.send(caller, { name: 'tag.deleted', subject: { kind: 'tag', id: tag.id }, data: {} });
  return { status: 204 };
};

export const tagAnswers: Readonly<Record<string, Answer>> = {
  listTags,
  createTag,
  updateTag,
  deleteTag,
};
