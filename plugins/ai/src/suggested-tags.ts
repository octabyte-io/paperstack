// The tags of an AI run: the organization's tags as AI lists them fresh through its own API client
// (every page, the most-used first, ties by name), the names it sends the AI provider (only names,
// the document's own tags named apart and left out of the list, which keeps the most-used first and
// stops at 300 names or 6,000 characters, whichever comes first, so a small local model still
// takes the request; matching still uses every tag), and what it keeps of the names the
// AI answers: each matched once, as the answer comes back, to the organization's tags (see
// `tag-matching.ts`), then cleaned up quietly in the AI's order: the same tag, or the same folded
// new name, kept only the first time; tags already on the document dropped; tags decided on the
// document before dropped (AI's memory on one document, see `keptTagsOf`); new names dropped
// while "Allow new tags" is off; the first 5 kept.
import type { HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';

import {
  foldedTagName,
  type MatchedTag,
  matchTagNames,
  mostUsedFirst,
  type OrganizationTag,
} from './tag-matching.js';

/** A tag as the api lists it. */
type ApiTag = Awaited<ReturnType<HandlerContext['api']['tags']['list']>>['items'][number];

/** One of the 12 colours a tag may have, by name. */
type TagColor = ApiTag['color'];

/** One of the organization's tags, with its colour. */
export interface ListedTag extends OrganizationTag {
  readonly color: TagColor;
}

/** The tags AI sends with a document: the organization's names, and the document's own apart. */
export interface SentTags {
  /** The organization's tag names, the most-used first, without the document's own. */
  readonly names: readonly string[];
  /** Whether some of those names were left out, to keep the list short. */
  readonly more: boolean;
  /** The names of the tags the document already has. */
  readonly onDocument: readonly string[];
}

/** How many tags AI asks for at a time while listing them: the most the api gives. */
const tagPage = 100;

/** The most tags AI keeps from one answer. */
const mostTags = 5;

/** The most names AI sends, and the most characters they make, one per line. */
const mostSentNames = 300;
const mostSentCharacters = 6_000;

/** Every one of the organization's tags, the most-used first (then by name), as AI sees them. */
export async function organizationTagsOf(ctx: HandlerContext): Promise<ListedTag[]> {
  const tags: ListedTag[] = [];
  let cursor: string | undefined;
  do {
    const page = await ctx.api.tags.list({
      query: { sort: 'most_used', limit: tagPage, ...(cursor === undefined ? {} : { cursor }) },
    });
    tags.push(
      ...page.items.map(({ id, name, color, documentCount }) => ({
        id,
        name,
        color,
        documentCount,
      })),
    );
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  // The api breaks equal-use ties by id; AI by name, so the same tags are sent every time.
  return tags.sort(mostUsedFirst);
}

/** The tags sent for a document carrying the tags `onDocument` (by id), of the organization's `tags`. */
export function sentTagsOf(tags: readonly ListedTag[], onDocument: ReadonlySet<string>): SentTags {
  const others = tags.filter(({ id }) => !onDocument.has(id)).map(({ name }) => name);
  const names = fittingNames(others);
  return {
    names,
    more: names.length < others.length,
    onDocument: tags.filter(({ id }) => onDocument.has(id)).map(({ name }) => name),
  };
}

/** The first of `names` that fit: up to 300, making up to 6,000 characters with a line break between each. */
function fittingNames(names: readonly string[]): string[] {
  const fitting: string[] = [];
  let characters = 0;
  for (const name of names.slice(0, mostSentNames)) {
    characters += (fitting.length > 0 ? 1 : 0) + Array.from(name).length;
    if (characters > mostSentCharacters) break;
    fitting.push(name);
  }
  return fitting;
}

/**
 * A tag suggestion decided on the document (accepted, rejected or counted as used), as AI remembers
 * it: the tag decided, or the tag added when a new tag was accepted (none for a new tag rejected),
 * and its name as the row keeps it.
 */
export interface DecidedTag {
  readonly tagId: string | null;
  readonly name: string;
}

/** What a matched tag is the same as: the tag's id, or a new name's folded form. */
const sameAs = (tag: MatchedTag) =>
  tag.kind === 'existing' ? `id ${tag.tagId}` : `new ${foldedTagName(tag.name)}`;

/**
 * Whether matched `tag` is one of the tags `decided` on the document, so never suggested there
 * again: its tag is a decided one's, or its name (an existing tag's own) folds to a decided one's.
 * A tag taken off the document by hand needs nothing more: its accepted row is remembered.
 */
function isDecided(
  tag: MatchedTag,
  decided: readonly DecidedTag[],
  tagName: ReadonlyMap<string, string>,
): boolean {
  const name = tag.kind === 'new' ? tag.name : (tagName.get(tag.tagId) ?? '');
  const folded = foldedTagName(name);
  return decided.some(
    (each) =>
      (tag.kind === 'existing' && each.tagId === tag.tagId) ||
      (folded !== '' && foldedTagName(each.name) === folded),
  );
}

/**
 * What AI keeps of the tag `names` the AI answered for a document carrying the tags `onDocument`
 * (by id), `decided` on it before: matched to the organization's `tags`, cleaned up as above, in
 * the AI's order, a new name dropped unless `newTags` ("Allow new tags") lets it be. Only this
 * document's decisions count: there is no learning across documents.
 */
export function keptTagsOf(
  names: readonly string[],
  tags: readonly OrganizationTag[],
  onDocument: ReadonlySet<string>,
  decided: readonly DecidedTag[],
  newTags = true,
): MatchedTag[] {
  const tagName = new Map(tags.map(({ id, name }) => [id, name]));
  const seen = new Set<string>();
  return matchTagNames(names, tags)
    .filter((tag) => {
      const same = sameAs(tag);
      if (seen.has(same)) return false;
      seen.add(same);
      if (isDecided(tag, decided, tagName)) return false;
      return tag.kind === 'new' ? newTags : !onDocument.has(tag.tagId);
    })
    .slice(0, mostTags);
}
