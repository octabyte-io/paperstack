import type { Client } from 'openapi-fetch';
import { z } from 'zod';
import { loadAllPages, type Page } from './all-pages';
import { Problem, troubleText } from './form-problem';
import { documentCountLabel, tidyName } from './named-items';
import { createApiClient } from '@/lib/api/client';
import type { components, paths } from '@/lib/api/schema.gen';
import type { LoadRefusal } from './page-load';
import { type TagColor, tagColorNames } from './tag-colors';
import type { DocumentTag } from './tag-line';

/** A tag as `GET /api/v1/tags` lists it, with how many documents in use carry it. */
export type Tag = components['schemas']['Tag'];
/** One page of the organization's tags, in the order asked for. */
export type TagPage = components['schemas']['TagPage'];

/** An order the tag list comes in: by name ignoring case, most used first, or newest first. */
export type TagSort = NonNullable<
  NonNullable<paths['/api/v1/tags']['get']['parameters']['query']>['sort']
>;

/** The sorts the Tags page offers, in the order it offers them, each with its label. */
export const tagSorts: readonly { sort: TagSort; label: string }[] = [
  { sort: 'name', label: 'Name A–Z' },
  { sort: 'most_used', label: 'Most used' },
  { sort: 'newest', label: 'Newest' },
];

/** The sort an address's `sort` asks for: Name A–Z when it is missing or not one of {@link tagSorts}. */
export function tagSortOf(value: unknown): TagSort {
  return tagSorts.find(({ sort }) => sort === value)?.sort ?? 'name';
}

/**
 * The tag list's query for `search` in `sort` order, after `cursor` when given: a blank search and
 * Name A–Z (the api's default) are left out.
 */
export function tagListQuery(search: string, sort: TagSort, cursor?: string) {
  return {
    ...(search && { q: search }),
    ...(sort !== 'name' && { sort }),
    ...(cursor && { cursor }),
  };
}

/** The Tags page's address showing `search` in `sort` order, leaving out a blank search and Name A–Z. */
export function tagsAddress({ search, sort }: { search: string; sort: TagSort }): string {
  const query = new URLSearchParams(tagListQuery(search, sort)).toString();
  return query ? `/tags?${query}` : '/tags';
}

/**
 * The documents list filtered to the tag `tagId`: the list's address carrying the tag's id, the same
 * `?tag=<id>` form the documents list call takes.
 */
export function tagFilterAddress(tagId: string): string {
  return `/?${new URLSearchParams({ tag: tagId }).toString()}`;
}

/** A {@link Tag} as the api answers it, to check an answer really is one. */
const TagAnswer = z.object({
  id: z.string(),
  name: z.string(),
  color: z.enum(tagColorNames as [Tag['color'], ...Tag['color'][]]),
  documentCount: z.number(),
  createdAt: z.string(),
}) satisfies z.ZodType<Tag>;

/**
 * What came of saving a tag: the tag as saved, or why not, worded to show in its row; when the name
 * was taken, also the tag that has it (`taken`).
 */
export type SaveTagOutcome =
  { kind: 'saved'; tag: Tag } | { kind: 'refused'; note: string; taken?: Tag };

/** A `409 tag_name_taken` problem, which carries the tag that already has the name. */
const NameTaken = Problem.extend({ code: z.literal('tag_name_taken'), tag: TagAnswer });

/**
 * Turns the answer to creating or changing a tag (`POST /api/v1/tags` or `PATCH
 * /api/v1/tags/:id`: its status and body; status 0 when the api didn't answer) into what the
 * editing row does next. A taken name, a bad name, a refused role or a tag gone meanwhile are said
 * in the api's own words.
 */
export function saveTagOutcome(status: number, body: unknown): SaveTagOutcome {
  const saved = TagAnswer.safeParse(body);
  if ((status === 200 || status === 201) && saved.success)
    return { kind: 'saved', tag: saved.data };
  const problem = Problem.safeParse(body).data;
  if (problem?.code === 'validation_failed') {
    return { kind: 'refused', note: problem.errors?.[0]?.message ?? problem.detail };
  }
  const taken = NameTaken.safeParse(body).data;
  if (taken) return { kind: 'refused', note: taken.detail, taken: taken.tag };
  if (problem?.code === 'not_allowed' || problem?.code === 'tag_not_found') {
    return { kind: 'refused', note: problem.detail };
  }
  return { kind: 'refused', note: troubleText(body) };
}

/**
 * Creates a tag named `name` (tidied as the api saves it) in `color` with `POST /api/v1/tags`, and
 * says what came of it as {@link saveTagOutcome} does. The Tags page and the details panel both
 * make tags this way.
 */
export async function createTag(
  name: string,
  color: TagColor,
  client = createApiClient(),
): Promise<SaveTagOutcome> {
  try {
    const { data, error, response } = await client.POST('/api/v1/tags', {
      body: { name: tidyName(name), color },
    });
    return saveTagOutcome(response.status, data ?? error);
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return saveTagOutcome(0, undefined);
  }
}

/**
 * The tag list after `tag` was created: it shows first, so its maker sees it; it keeps its own
 * place in the name order once the page loads again.
 */
export function withCreated(shown: Page<Tag>, tag: Tag): Page<Tag> {
  return { ...shown, items: [tag, ...shown.items.filter((item) => item.id !== tag.id)] };
}

/** The tag list with `tag` changed where it shows. */
export function withChanged(shown: Page<Tag>, tag: Tag): Page<Tag> {
  return { ...shown, items: shown.items.map((item) => (item.id === tag.id ? tag : item)) };
}

/**
 * What to send to change `tag` to `name` and `color`: only what really changes (the name compared
 * as the api keeps it, spaces trimmed and squeezed), or `undefined` when nothing does.
 */
export function tagChanges(
  tag: Pick<Tag, 'name' | 'color'>,
  name: string,
  color: Tag['color'],
): { name?: string; color?: Tag['color'] } | undefined {
  const changes = {
    ...(tidyName(name) !== tag.name && { name }),
    ...(color !== tag.color && { color }),
  };
  return Object.keys(changes).length > 0 ? changes : undefined;
}

/**
 * Every tag of the organization, A to Z, as documents carry them (`GET /api/v1/tags`, page after
 * page), asked through `client` with the request options `init` (such as asking as the visitor).
 * `refused` is handed the api's answer to a page it refused.
 */
export async function loadEveryTag(
  client: Client<paths>,
  init: { cache?: 'no-store'; headers?: Headers } = {},
  refused: (body: unknown) => void = () => undefined,
): Promise<DocumentTag[] | LoadRefusal> {
  const tags = await loadAllPages(async (cursor) => {
    const { data, error, response } = await client.GET('/api/v1/tags', {
      ...init,
      params: { query: { limit: 100, ...(cursor === undefined ? {} : { cursor }) } },
    });
    if (!data) refused(error);
    return { status: response.status, ...(data && { page: data }) };
  });
  if (typeof tags === 'string') return tags;
  return tags.map(({ id, name, color }) => ({ id, name, color }));
}

/**
 * The question asked before deleting `tag`, and what it means: how many documents in use lose the
 * tag (they stay), or that it is on none. There is no undo.
 */
export function deleteTagConfirm(tag: Pick<Tag, 'name' | 'documentCount'>): {
  question: string;
  description: string;
} {
  const count = tag.documentCount;
  const what =
    count === 0
      ? "It isn't on any documents."
      : `It will be removed from ${documentCountLabel(count)}. ${count === 1 ? 'The document stays.' : 'The documents stay.'}`;
  return {
    question: `Delete the tag '${tag.name}'?`,
    description: `${what} This can't be undone.`,
  };
}

/** What came of deleting a tag: gone (also when someone deleted it first), or not, with why. */
export type DeleteTagOutcome = { kind: 'deleted' } | { kind: 'failed'; note: string };

/** Turns the answer to `DELETE /api/v1/tags/:id` (status 0 when the api didn't answer) into what the Tags page does next. */
export function deleteTagOutcome(status: number, body: unknown): DeleteTagOutcome {
  if (status === 204) return { kind: 'deleted' };
  const problem = Problem.safeParse(body).data;
  if (problem?.code === 'tag_not_found') return { kind: 'deleted' };
  return {
    kind: 'failed',
    note: `Not deleted. ${problem?.code === 'not_allowed' ? problem.detail : troubleText(body)}`,
  };
}

/** The tag list without the tag `id`. */
export function withoutTag(shown: Page<Tag>, id: string): Page<Tag> {
  return { ...shown, items: shown.items.filter((item) => item.id !== id) };
}
