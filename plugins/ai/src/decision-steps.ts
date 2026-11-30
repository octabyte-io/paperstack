// The pieces the "AI suggestions" section's decisions share (see `use-decisions.tsx` and
// `use-tag-decisions.tsx` and `use-field-decisions.tsx`): how one step of a decision ended, the api's refusals read and worded,
// and the steps every decision is made of.
import type { CallOutcome, SectionProps } from '@octabyte-io/paperstack-plugin-sdk/ui';

import type { Taken } from './accept-all-summary.js';
import type { Accepted } from './suggestion-decisions.js';
import type { Suggestions } from './use-suggestions.js';

/** The code PaperStack answers a call with when the document is gone, to the trash or for good. */
export const documentGone = 'document_not_found';

/** Why a decision changed nothing: the person may no longer edit the document. */
export const cantEdit = 'You can no longer edit this document.';

/**
 * How one step of a decision ended: done; the document went out of reach (to the trash, or hidden
 * from plugins), which the section shows itself; the person may no longer edit it; or another
 * problem, in a plain sentence.
 */
export type Step =
  | { readonly kind: 'done' }
  | { readonly kind: 'gone' }
  | { readonly kind: 'cantEdit' }
  | { readonly kind: 'problem'; readonly message: string };

/** What "Accept all" did with one kind of suggestion: each taken or why not, or the step that stopped them. */
export type TakenAll = { readonly kind: 'taken'; readonly taken: readonly Taken[] } | Step;

/** A step that went through. */
export const done: Step = { kind: 'done' };

/** A step that failed with `message`. */
export const problem = (message: string): Step => ({ kind: 'problem', message });

/** Whether `step` stops every decision after it, as "Accept all" goes on through the others. */
export const stopsAll = (step: Step) => step.kind === 'gone' || step.kind === 'cantEdit';

/** What the section says after `step`: nothing once done, or once the section shows it itself. */
export function messageOf(step: Step): string | undefined {
  if (step.kind === 'problem') return step.message;
  return step.kind === 'cantEdit' ? cantEdit : undefined;
}

/** The api's refusal `error`, told by its name, as a UI file carries no copy of the api-client. */
export const refusalOf = (error: unknown) =>
  error instanceof Error && error.name === 'PaperStackError'
    ? (error as Error & {
        code: string;
        detail: string;
        problem: { errors?: readonly { message?: unknown }[]; tag?: { id?: unknown } };
      })
    : undefined;

/**
 * Why the api refused with `error`, in its own words: each field's message when it named fields
 * (such as "Title can't be empty."), else its detail.
 */
export function whyRefused(error: unknown): string {
  const refusal = refusalOf(error);
  if (refusal === undefined) return 'PaperStack couldn’t be reached.';
  const fields = (refusal.problem.errors ?? [])
    .map(({ message }) => message)
    .filter((message) => typeof message === 'string');
  return fields.length > 0 ? fields.join(' ') : refusal.detail;
}

/**
 * What the `decide` call is sent: suggestions accepted, rejected and brought back, by id; a type,
 * not an interface, so it goes as a call's plain JSON input.
 */
export type DecideInput = {
  readonly accept?: Accepted[];
  readonly reject?: string[];
  readonly reopen?: string[];
  /** Suggestions removed, as PaperStack refused to save their value. */
  readonly drop?: string[];
};

/**
 * What asking the `suggestions` call again before a write found: the suggestions still waiting,
 * with its fresh answer (none when it couldn't be read), or a step that stops the write.
 */
export type Checked = { readonly kind: 'waiting'; readonly fresh: Suggestions | undefined } | Step;

/** What asking the `suggestions` call again found: its answer, or the step it stopped at. */
export type Fresh =
  | { readonly kind: 'answered'; readonly answer: Suggestions }
  | { readonly kind: 'stopped'; readonly step: Step };

/** A note shown after a single tag accept or reject, with Undo, or after "Accept all", without. */
export interface UndoNote {
  /** Tells notes apart, so each new one shows afresh. */
  readonly key: number;
  readonly text: string;
  readonly undo?: () => Promise<void>;
}

/** The section's props a decision uses. */
export type DecidingProps = Pick<SectionProps, 'document' | 'call' | 'api' | 'refresh' | 'can'>;

/** The steps every decision is made of, as the section's decisions hook gives them. */
export interface DecisionSteps {
  readonly props: DecidingProps;
  /** Runs `work` alone, keeping the message the step it ends with has. */
  readonly alone: (work: () => Promise<Step>) => Promise<void>;
  /** Asks the `suggestions` call again and shows its answer; answers its outcome. */
  readonly check: () => Promise<CallOutcome>;
  /** Shows `answer`. */
  readonly show: (answer: Suggestions) => void;
  /** Records `input` with the `decide` call. */
  readonly record: (input: DecideInput) => Promise<Step>;
  /** Records filled line `id` undone with the `undo` call, its value put back already. */
  readonly recordUndo: (id: string) => Promise<Step>;
  /**
   * Asks the `suggestions` call again, without showing its answer: stopped when the document is
   * out of reach, or the call fails.
   */
  readonly fresh: () => Promise<Fresh>;
  /**
   * Asks the `suggestions` call again before writing for suggestion `ids`: a title or description
   * no longer waiting stops; a tag or field value suggestion stops only once decided, as one no
   * longer answered (its tag deleted, or already on the document) is told by the write.
   */
  readonly stillWaiting: (
    ids: readonly string[],
    of: 'suggestions' | 'tags' | 'fields',
  ) => Promise<Checked>;
  /**
   * The step a write the api refused with `error` ends: once it answers the document gone, asks
   * the `suggestions` call whether it is out of reach or only no longer editable; else `otherwise`.
   */
  readonly refusedWrite: (error: unknown, otherwise: (error: unknown) => Step) => Promise<Step>;
  /** Shows the note `text`, whose Undo runs `undo` alone; with no `undo`, no Undo. */
  readonly noteThat: (text: string, undo?: () => Promise<Step>) => void;
}
