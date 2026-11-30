import type { Client } from 'openapi-fetch';
import { z } from 'zod';
import type { Document } from './document-list';
import { makeTag, shownTags, type TagChange, tagsUnlistedText } from './document-tags';
import { levelTooLowText, Problem, notAllowedText, troubleText } from './form-problem';
import { createApiClient } from './lib/api/client';
import type { paths } from './lib/api/schema.gen';
import { randomTagColor, type TagColor } from './tag-colors';
import { documentTagsMax } from './tag-limits';
import { documentsCount, tidyName } from './named-items';
import { loadEveryTag } from './tag-list';
import type { DocumentTag } from './tag-line';

/**
 * One chip of the bulk tag picker: its tag and whether it is on all, some or none of the selected
 * documents; on some, how many carry it, such as "4/6".
 */
export type BulkChip =
  { tag: DocumentTag; on: 'all' | 'none' } | { tag: DocumentTag; on: 'some'; count: string };

/** The picker's chips for `tags`, in their order, worked out from the `selected` rows' own tags. */
export function bulkChips(tags: readonly DocumentTag[], selected: readonly Document[]): BulkChip[] {
  return tags.map((tag) => {
    const carrying = selected.filter((document) => document.tags.some(({ id }) => id === tag.id));
    if (carrying.length === 0) return { tag, on: 'none' };
    if (carrying.length === selected.length) return { tag, on: 'all' };
    return { tag, on: 'some', count: `${String(carrying.length)}/${String(selected.length)}` };
  });
}

/** What a click on `chip` does to every selected document: removes a tag on all, adds any other. */
export function changeFor(chip: BulkChip): TagChange {
  return { kind: chip.on === 'all' ? 'remove' : 'add', tag: chip.tag };
}

/** What the picker offers for what is typed: the tags left to click, and "Create "X" and add". */
interface PickerChoices {
  tags: DocumentTag[];
  create?: { name: string; label: string };
}

/**
 * What the picker offers for `typed`: the `tags` whose name holds it ignoring case (all of them for
 * an empty box), and, for someone who may make tags (`canCreate`, `tags.create`) when no tag has
 * exactly that name, "Create "X" and add". The picker lists every tag, so the exact name is read
 * from them; a colleague's tag made meanwhile is caught when the name is taken.
 */
export function pickerChoices(
  tags: readonly DocumentTag[],
  typed: string,
  { canCreate }: { canCreate: boolean },
): PickerChoices {
  const name = tidyName(typed);
  if (name === '') return { tags: [...tags] };
  const lower = name.toLowerCase();
  const matching = tags.filter((tag) => tag.name.toLowerCase().includes(lower));
  const exact = matching.some((tag) => tag.name.toLowerCase() === lower);
  if (!canCreate || exact) return { tags: matching };
  return { tags: matching, create: { name, label: `Create "${name}" and add` } };
}

/** The line above the chips, for `count` selected documents (one: a row menu's Tags…, say). */
export function bulkHint(count: number): string {
  if (count === 1)
    return 'Click a tag to put it on this document. Click a ticked tag to take it off.';
  const all = `all ${String(count)}`;
  return `Click a tag to put it on ${all}. Click a ticked tag to take it off ${all}.`;
}

/**
 * The selected `documents` with `change` shown at once, while it is saved: the tag added in the api's
 * order, or gone. A failed save shows the documents as they were again.
 */
export function shownAtOnce(documents: readonly Document[], change: TagChange): Document[] {
  return documents.map((document) => ({ ...document, tags: shownTags(document.tags, [change]) }));
}

/** The tags a bulk tag picker offers, or why there are none to show. */
export type PickerTags =
  { kind: 'loaded'; tags: DocumentTag[] } | { kind: 'failed'; message: string };

/** Every tag of the organization, A to Z (`GET /api/v1/tags`, page after page), for the picker. */
export async function loadPickerTags(
  client: Client<paths> = createApiClient(),
): Promise<PickerTags> {
  let refusal: unknown;
  const tags = await loadEveryTag(client, {}, (body) => {
    refusal = body;
  });
  if (typeof tags === 'string') return { kind: 'failed', message: tagsUnlistedText(refusal) };
  return { kind: 'loaded', tags };
}

/**
 * What came of a bulk tag change: every selected document as the api answered it (with colleagues'
 * changes too) and the note to show, or why nothing changed, with the selected documents someone
 * else removed meanwhile (`gone`).
 */
export type BulkOutcome =
  | { kind: 'saved'; documents: Document[]; note: string }
  | { kind: 'failed'; message: string; gone: string[] };

/** A refusal of the bulk call, which may list the documents it is about. */
const BulkProblem = Problem.extend({ documentIds: z.array(z.string()).optional() });

/** Why nothing changed, worded for a toast, from the api's `problem` (none when it didn't answer). */
function failedOutcome(
  change: TagChange,
  problem: z.infer<typeof BulkProblem> | undefined,
): BulkOutcome {
  const listed = problem?.documentIds ?? [];
  if (problem?.code === 'document_not_found') {
    const removed = listed.length === 1 ? 'was removed' : 'were removed';
    return {
      kind: 'failed',
      message: `${documentsCount(listed.length)} ${removed} by someone else`,
      gone: listed,
    };
  }
  if (problem?.code === 'too_many_tags') {
    const has = listed.length === 1 ? 'has' : 'have';
    return {
      kind: 'failed',
      message: `A document can have at most ${String(documentTagsMax)} tags. ${String(listed.length)} of the selected documents already ${has} too many to add this.`,
      gone: [],
    };
  }
  const why =
    problem?.code === 'tag_not_found'
      ? "This tag isn't available any more. It may have been deleted."
      : problem?.code === 'not_allowed'
        ? notAllowedText
        : problem?.code === 'level_too_low'
          ? levelTooLowText
          : troubleText(problem);
  const done = change.kind === 'add' ? 'added' : 'removed';
  return { kind: 'failed', message: `${change.tag.name} wasn't ${done}. ${why}`, gone: [] };
}

/**
 * Saves `change` on every document of `documentIds` with one call (`POST
 * /api/v1/documents/tags`), all or nothing, and says what came of it: a note such as "Added
 * Invoice to 6 documents", or why nothing changed (selected documents removed meanwhile, documents
 * already full, the tag gone, the role, or server trouble).
 */
export async function saveBulkTags(
  documentIds: readonly string[],
  change: TagChange,
  client: Client<paths> = createApiClient(),
): Promise<BulkOutcome> {
  const tagIds = [change.tag.id];
  try {
    const { data, error } = await client.POST('/api/v1/documents/tags', {
      body: {
        documentIds: [...documentIds],
        ...(change.kind === 'add' ? { add: tagIds } : { remove: tagIds }),
      },
    });
    if (!data) return failedOutcome(change, BulkProblem.safeParse(error).data);
    const count = documentsCount(data.items.length);
    const { name } = change.tag;
    return {
      kind: 'saved',
      documents: data.items,
      note: change.kind === 'add' ? `Added ${name} to ${count}` : `Removed ${name} from ${count}`,
    };
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return failedOutcome(change, undefined);
  }
}

/**
 * "Create "X" and add": makes a tag named `name` (in a color `pick`ed at random) and then adds it
 * to every document of `documentIds` with one bulk call, saying "Created Acme and added it to 2
 * documents". When a colleague just took the name (`409 tag_name_taken`) their tag is added
 * instead, and the note says it was added. A tag that can't be made changes nothing.
 */
export async function createAndAddTag(
  documentIds: readonly string[],
  name: string,
  client: Client<paths> = createApiClient(),
  pick: () => TagColor = randomTagColor,
): Promise<BulkOutcome> {
  const made = await makeTag({ name, color: pick() }, client);
  if (made.kind === 'failed') return { kind: 'failed', message: made.message, gone: [] };
  const outcome = await saveBulkTags(documentIds, { kind: 'add', tag: made.tag }, client);
  if (outcome.kind === 'failed' || !made.created) return outcome;
  const count = documentsCount(outcome.documents.length);
  return { ...outcome, note: `Created ${made.tag.name} and added it to ${count}` };
}

/** The note after a bulk tag change: what changed, or why nothing did. */
export interface BulkNote {
  tone: 'success' | 'error';
  text: string;
}

/** Where a bulk tag change shows: the rows on screen, and the selection. */
interface BulkScreen {
  /** Shows these documents' rows as given. */
  show: (documents: readonly Document[]) => void;
  /** Drops these documents from the selection. */
  drop: (gone: readonly string[]) => void;
}

/**
 * Runs one bulk tag change on the `selected` documents: `change` (when given) shows on their rows
 * at once, `save` saves it for their ids, and then the rows show the documents as the api answered
 * (colleagues' changes too); a failed save puts the rows back as they were and drops the documents
 * someone else removed meanwhile from the selection. Answers the note to show.
 */
export async function runBulkChange(
  selected: readonly Document[],
  save: (documentIds: string[]) => Promise<BulkOutcome>,
  screen: BulkScreen,
  change?: TagChange,
): Promise<BulkNote> {
  const before = [...selected];
  if (change) screen.show(shownAtOnce(before, change));
  const outcome = await save(before.map(({ id }) => id));
  if (outcome.kind === 'saved') {
    screen.show(outcome.documents);
    return { tone: 'success', text: outcome.note };
  }
  screen.show(before);
  screen.drop(outcome.gone);
  return { tone: 'error', text: outcome.message };
}
