// Accepting and rejecting the AI tag suggestions of the "AI suggestions" section (ADR 0123), on
// the steps the section's decisions share (see `decision-steps.ts`). Accept adds the tag to the
// document as the person who clicked, then records it with the `decide` call. A new tag is first
// matched again to today's tags (the `match-tag` call): a match is added instead; else the tag is
// created as the person, with no colour given so it gets a random one, and a lost race to create
// it adds the tag that won. Someone who may not create tags gets a lock on a new tag instead, as
// when the create is refused at the click. A tag already on the document (added by hand, or by
// someone else) counts as done, quietly: nothing is added and no note shows. Each single accept
// or reject shows a note with Undo: Undo of a reject brings the suggestion back to waiting, Undo
// of an accept first takes the tag off the document as the person. "Accept all" takes every
// waiting tag one by one: one that fails, or a locked new tag, stays waiting and never blocks the
// rest; one that dropped out meanwhile (decided, its tag deleted or already on the document)
// counts as done.
import { useState } from 'react';

import type { Taken } from './accept-all-summary.js';
import {
  type DecisionSteps,
  done,
  problem,
  refusalOf,
  type Step,
  type TakenAll,
  whyRefused,
} from './decision-steps.js';
import type { ShownTag, Suggestions } from './use-suggestions.js';

/** The start of why a new tag is locked, as the chip's line and "Accept all"'s note say it. */
const onlyCreators = 'Only someone who can create tags can add';

/** Why a new tag shows a lock instead of ✓. */
export const lockedLine = `${onlyCreators} this new tag`;

/** Why a locked new tag isn't added, as "Accept all" sums it up. */
const lockedWhy = `${onlyCreators} it.`;

/** Why the tag of an accepted suggestion can't be added: it was deleted. */
const tagGone = 'This tag no longer exists.';

/** Each api refusal of a tag change the section words itself, by its code. */
const tagRefusals: Readonly<Record<string, Step>> = {
  tag_not_found: problem(tagGone),
  too_many_tags: problem('This document already has 50 tags.'),
  level_too_low: { kind: 'cantEdit' },
  not_allowed: { kind: 'cantEdit' },
};

/** Why adding or taking off the tag failed. */
const tagProblem = (error: unknown): Step =>
  tagRefusals[refusalOf(error)?.code ?? ''] ??
  problem(`Couldn’t change the tags: ${whyRefused(error)}`);

/** The tag the `match-tag` call answered matched, if any. */
function matchedTagOf(answer: unknown): string | undefined {
  const tagId =
    typeof answer === 'object' && answer !== null && 'tagId' in answer ? answer.tagId : null;
  return typeof tagId === 'string' ? tagId : undefined;
}

/**
 * What adding a tag suggestion's tag came to: the tag added and recorded; on the document
 * already, so done quietly; dropped out, its tag deleted meanwhile; locked, as the person may not
 * create the new tag; or the step it failed at.
 */
type TagOutcome =
  | { readonly kind: 'added'; readonly tagId: string }
  | { readonly kind: 'onAlready' }
  | { readonly kind: 'dropped' }
  | { readonly kind: 'locked' }
  | { readonly kind: 'failed'; readonly step: Step };

/** The tag a new tag suggestion is added as, or why there is none. */
type Found =
  | { readonly kind: 'found'; readonly tagId: string }
  | Extract<TagOutcome, { kind: 'locked' | 'failed' }>;

/** What the tag decisions give the section, and "Accept all" its tag part. */
export interface TagDecisions {
  /** Whether the person may create tags, so accept a new one: not once a create was refused. */
  readonly canCreateTags: boolean;
  readonly acceptTag: (tag: ShownTag) => Promise<void>;
  readonly rejectTag: (tag: ShownTag) => Promise<void>;
  /** Brings a rejected tag back to waiting, from the "Not added" line. */
  readonly bringBack: (tag: ShownTag) => Promise<void>;
  /**
   * "Accept all"'s tags: every tag waiting in `now`, one by one, skipping new ones while the
   * person may not create tags. Answers what was taken, or the step that stopped them all.
   */
  readonly acceptWaiting: (now: Suggestions) => Promise<TakenAll>;
}

/** Deciding tag suggestions on the section's shared `steps`. */
export function useTagDecisions(steps: DecisionSteps): TagDecisions {
  const { props, alone, check, show, record, stillWaiting, refusedWrite, noteThat } = steps;
  const { document, call, api, refresh, can } = props;
  const [createRefused, setCreateRefused] = useState(false);
  const canCreateTags = can('tags.create') && !createRefused;

  /** Sets suggestion `tag` back to waiting, first taking tag `addedId` off the document, if any. */
  const reopen = async (tag: ShownTag, addedId?: string): Promise<Step> => {
    if (addedId !== undefined) {
      try {
        await api.documents.removeTag({ path: { id: document.id, tagId: addedId } });
      } catch (error) {
        // A tag deleted meanwhile is off the document already.
        if (refusalOf(error)?.code !== 'tag_not_found') return refusedWrite(error, tagProblem);
      }
      refresh();
    }
    return record({ reopen: [tag.id] });
  };

  /**
   * The tag to add for new tag `tag`: one of today's tags it matches, else the tag created as the
   * person, or the one that won a race to create it; or why there is none.
   */
  const tagFor = async (tag: ShownTag): Promise<Found> => {
    const matched = await call('match-tag', { id: tag.id });
    if (!matched.ok) return { kind: 'failed', step: problem(matched.message) };
    const tagId = matchedTagOf(matched.answer);
    if (tagId !== undefined) return { kind: 'found', tagId };
    try {
      // No colour, so it gets a random one of the 12, as any new tag.
      return { kind: 'found', tagId: (await api.tags.create({ body: { name: tag.name } })).id };
    } catch (error) {
      const refusal = refusalOf(error);
      if (refusal?.code === 'not_allowed') return { kind: 'locked' };
      const winner = refusal?.problem.tag?.id;
      if (refusal?.code === 'tag_name_taken' && typeof winner === 'string') {
        return { kind: 'found', tagId: winner };
      }
      return { kind: 'failed', step: problem(`Couldn’t create the tag: ${whyRefused(error)}`) };
    }
  };

  /**
   * Adds tag suggestion `tag`'s tag to the document as the person, then records it accepted; a
   * tag the document carries already (`onDocument`, as last answered) is recorded only.
   */
  const addTag = async (tag: ShownTag, onDocument: readonly string[]): Promise<TagOutcome> => {
    let tagId = tag.tagId;
    if (tag.new) {
      const found = await tagFor(tag);
      if (found.kind !== 'found') return found;
      tagId = found.tagId;
    }
    if (tagId === null) return { kind: 'dropped' };
    const added = tagId;
    if (onDocument.includes(added)) {
      const recorded = await record({ accept: [{ id: tag.id, tagId: added }] });
      return recorded.kind === 'done' ? { kind: 'onAlready' } : { kind: 'failed', step: recorded };
    }
    try {
      await api.documents.addTag({ path: { id: document.id, tagId: added } });
    } catch (error) {
      if (refusalOf(error)?.code === 'tag_not_found') return { kind: 'dropped' };
      return { kind: 'failed', step: await refusedWrite(error, tagProblem) };
    }
    refresh();
    const recorded = await record({ accept: [{ id: tag.id, tagId: added }] });
    return recorded.kind === 'done'
      ? { kind: 'added', tagId: added }
      : { kind: 'failed', step: recorded };
  };

  const acceptTag = (tag: ShownTag) =>
    alone(async () => {
      const checked = await stillWaiting([tag.id], 'tags');
      if (checked.kind !== 'waiting') return checked;
      const onDocument = checked.fresh?.now.tagIds ?? [];
      // Counted as done once the document carries it: it drops out of the tray, quietly.
      if (checked.fresh !== undefined && tag.tagId !== null && onDocument.includes(tag.tagId)) {
        show(checked.fresh);
        return done;
      }
      const outcome = await addTag(tag, onDocument);
      switch (outcome.kind) {
        case 'added':
          noteThat(`Added '${tag.name}'`, () => reopen(tag, outcome.tagId));
          return done;
        case 'onAlready':
          return done;
        case 'locked':
          setCreateRefused(true);
          return done;
        case 'failed':
          return outcome.step;
        case 'dropped':
          // A deleted tag drops out of the tray once the section asks again.
          await check();
          return problem(tagGone);
      }
    });

  const rejectTag = (tag: ShownTag) =>
    alone(async () => {
      const recorded = await record({ reject: [tag.id] });
      if (recorded.kind === 'done') noteThat(`Rejected '${tag.name}'`, () => reopen(tag));
      return recorded;
    });

  const bringBack = (tag: ShownTag) => alone(() => reopen(tag));

  const acceptWaiting = async (now: Suggestions): Promise<TakenAll> => {
    const taken: Taken[] = [];
    let mayCreate = canCreateTags;
    let droppedOut = false;
    for (const tag of now.tags.filter((each) => each.state === 'suggested')) {
      const outcome: TagOutcome =
        tag.new && !mayCreate ? { kind: 'locked' } : await addTag(tag, now.now.tagIds);
      if (outcome.kind === 'added') taken.push({ what: tag.name });
      else if (outcome.kind === 'dropped' || outcome.kind === 'onAlready') droppedOut = true;
      else if (outcome.kind === 'locked') {
        mayCreate = false;
        setCreateRefused(true);
        taken.push({ what: tag.name, problem: lockedWhy });
      } else if (outcome.step.kind === 'problem') {
        taken.push({ what: tag.name, problem: outcome.step.message });
      } else return outcome.step;
    }
    if (droppedOut) await check();
    return { kind: 'taken', taken };
  };

  return { canCreateTags, acceptTag, rejectTag, bringBack, acceptWaiting };
}
