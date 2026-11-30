// Accepting and rejecting AI suggestions from the "AI suggestions" section (ADR 0123). Accept first
// asks the `suggestions` call again, so a suggestion someone decided in another tab changes
// nothing; then writes to the document through the section's `api`, as the person who clicked;
// then records it with the `decide` call, a title or description with the text written as the
// document answered the write (PaperStack tidies it). Tags and field values are decided in
// `use-tag-decisions.tsx` and `use-field-decisions.tsx` on the same steps (see
// `decision-steps.ts`). A write that fails leaves the suggestion waiting.
// "Accept all" takes every waiting suggestion so, one by one, the title and the description
// first, then each tag, then each field value whose field is still empty, and ends with one note
// summing up what was taken, and what wasn't and why (see `accept-all-summary.ts`). Reject only records. A refusal as for a gone document, while the
// `suggestions` call still answers, means the person may no longer edit it; once that call is
// refused too, the document is out of reach, which the section shows itself. Each failure keeps a
// plain message, and what the call answers last is shown. Each call sends the person's time zone,
// which a zone-less moment is read in.
import type { CallOutcome } from '@octabyte-io/paperstack-plugin-sdk/ui';
import { useCallback, useState } from 'react';

import { summaryOf, type Taken } from './accept-all-summary.js';
import {
  type Checked,
  type DecideInput,
  type DecidingProps,
  type DecisionSteps,
  documentGone,
  done,
  type Fresh,
  messageOf,
  problem,
  refusalOf,
  type Step,
  stopsAll,
  type UndoNote,
  whyRefused,
} from './decision-steps.js';
import { lookingFrom } from './moment-value.js';
import { isSuggestions, type ShownSuggestion, type Suggestions } from './use-suggestions.js';
import { type FieldDecisions, useFieldDecisions } from './use-field-decisions.js';
import { type TagDecisions, useTagDecisions } from './use-tag-decisions.js';
import { type FillUndos, useFillUndos } from './use-undo-fills.js';

export type { UndoNote } from './decision-steps.js';

/** One suggestion to accept, with the text to write: the suggestion's, or the Edit box's. */
export interface Accepting {
  readonly suggestion: ShownSuggestion;
  readonly value: string;
}

/** What the section shows and does while a person decides. */
export interface Decisions extends Omit<TagDecisions, 'acceptWaiting'>, FieldDecisions, FillUndos {
  /** What to show: the section's answer, a decision's among them. */
  readonly shown: Suggestions;
  /** Whether a decision is on its way, so no other starts. */
  readonly busy: boolean;
  /** Why the last decision didn't go through, if it didn't. */
  readonly problem: string | undefined;
  /** The note of the last single tag accept or reject, or of "Accept all", while it shows. */
  readonly note: UndoNote | undefined;
  readonly closeNote: () => void;
  /** Writes one suggestion's value to the document as the person, then records it accepted. */
  readonly accept: (accepting: Accepting) => Promise<void>;
  /**
   * Takes every waiting suggestion, one by one: the title and the description (`values`, with the
   * text to write), then every tag, skipping new ones while the person may not create tags, then
   * every field value whose field is still empty, an open Edit box's value of `fieldDrafts` (by
   * suggestion id) in place of the suggestion's.
   */
  readonly acceptAll: (
    values: readonly Accepting[],
    fieldDrafts: Readonly<Record<string, string | undefined>>,
  ) => Promise<void>;
  readonly reject: (suggestion: ShownSuggestion) => Promise<void>;
}

const alreadyDecided = problem('Someone already accepted or rejected this suggestion.');

const kindWords = { title: 'the title', description: 'the description' } as const;

/** The step a refused `call` ends, as it answered: out of reach when the document is gone. */
const refusedCall = (outcome: Extract<CallOutcome, { ok: false }>): Step =>
  outcome.code === documentGone ? { kind: 'gone' } : problem(outcome.message);

/**
 * Deciding the suggestions of `shown`, as the person looking, through the section's `props`; each
 * answer a decision brings is given to `show`, the section's own (see `use-suggestions.tsx`).
 */
export function useDecisions(
  props: DecidingProps,
  shown: Suggestions,
  show: (answer: Suggestions) => void,
): Decisions {
  const { document, call, api, refresh } = props;
  const [busy, setBusy] = useState(false);
  const [problemShown, setProblemShown] = useState<string>();
  const [note, setNote] = useState<UndoNote>();
  const closeNote = useCallback(() => {
    setNote(undefined);
  }, []);
  const alone = async (work: () => Promise<Step>) => {
    if (busy) return;
    setBusy(true);
    setProblemShown(undefined);
    try {
      setProblemShown(messageOf(await work()));
    } finally {
      setBusy(false);
    }
  };

  const check = async () => {
    const answered = await call('suggestions', lookingFrom());
    if (answered.ok && isSuggestions(answered.answer)) show(answered.answer);
    return answered;
  };

  /** Out of reach once the `suggestions` call is refused as gone too; else no longer editable. */
  const goneOrCantEdit = async (): Promise<Step> => {
    const answered = await check();
    return !answered.ok && answered.code === documentGone ? { kind: 'gone' } : { kind: 'cantEdit' };
  };

  /** Records `input` with change call `name`, showing its answer. */
  const recordWith = async (
    name: 'decide' | 'undo',
    input: DecideInput | { readonly id: string },
  ): Promise<Step> => {
    const outcome = await call(name, { ...input, ...lookingFrom() });
    if (outcome.ok) {
      if (isSuggestions(outcome.answer)) show(outcome.answer);
      return done;
    }
    if (outcome.code === documentGone) return goneOrCantEdit();
    await check();
    return problem(outcome.message);
  };

  const record = (input: DecideInput) => recordWith('decide', input);

  const recordUndo = (id: string) => recordWith('undo', { id });

  const fresh = async (): Promise<Fresh> => {
    const answered = await call('suggestions', lookingFrom());
    if (!answered.ok) return { kind: 'stopped', step: refusedCall(answered) };
    if (!isSuggestions(answered.answer)) {
      return { kind: 'stopped', step: problem('Couldn’t load the suggestions.') };
    }
    return { kind: 'answered', answer: answered.answer };
  };

  const stillWaiting = async (
    ids: readonly string[],
    of: 'suggestions' | 'tags' | 'fields',
  ): Promise<Checked> => {
    const fresh = await call('suggestions', lookingFrom());
    if (!fresh.ok && fresh.code === documentGone) return { kind: 'gone' };
    if (!fresh.ok || !isSuggestions(fresh.answer)) return { kind: 'waiting', fresh: undefined };
    const answered: readonly { id: string; state: string }[] = fresh.answer[of] ?? [];
    const stops = (id: string) => {
      const found = answered.find((each) => each.id === id);
      return found === undefined ? of === 'suggestions' : found.state !== 'suggested';
    };
    if (!ids.some(stops)) return { kind: 'waiting', fresh: fresh.answer };
    show(fresh.answer);
    return alreadyDecided;
  };

  const refusedWrite = async (error: unknown, otherwise: (error: unknown) => Step) =>
    refusalOf(error)?.code === documentGone ? goneOrCantEdit() : otherwise(error);

  const noteThat = (text: string, undo?: () => Promise<Step>) => {
    setNote({
      key: Date.now(),
      text,
      ...(undo === undefined
        ? {}
        : {
            undo: () => {
              setNote(undefined);
              return alone(undo);
            },
          }),
    });
  };

  const steps: DecisionSteps = {
    props,
    alone,
    check,
    show,
    record,
    recordUndo,
    fresh,
    stillWaiting,
    refusedWrite,
    noteThat,
  };
  const { acceptWaiting, ...tags } = useTagDecisions(steps);
  const { acceptEmpty, ...fields } = useFieldDecisions(steps);
  const undos = useFillUndos(steps);

  /** Writes `accepting`'s value to the document, then records it accepted. */
  const writeValue = async (accepting: Accepting): Promise<Step> => {
    const { suggestion, value } = accepting;
    let written: Readonly<Record<ShownSuggestion['kind'], string>>;
    try {
      written = await api.documents.update({
        path: { id: document.id },
        body: { [suggestion.kind]: value },
      });
    } catch (error) {
      return refusedWrite(error, () =>
        problem(`Couldn’t change ${kindWords[suggestion.kind]}: ${whyRefused(error)}`),
      );
    }
    refresh();
    return record({ accept: [{ id: suggestion.id, value: written[suggestion.kind] }] });
  };

  const accept = (accepting: Accepting) =>
    alone(async () => {
      const checked = await stillWaiting([accepting.suggestion.id], 'suggestions');
      if (checked.kind !== 'waiting') return checked;
      return writeValue(accepting);
    });

  const reject = (suggestion: ShownSuggestion) => alone(() => record({ reject: [suggestion.id] }));

  const acceptAll: Decisions['acceptAll'] = (values, fieldDrafts) =>
    alone(async () => {
      const fresh = await call('suggestions', lookingFrom());
      if (!fresh.ok) return refusedCall(fresh);
      if (!isSuggestions(fresh.answer)) return done;
      const now = fresh.answer;
      show(now);
      const takenValues: Taken[] = [];
      for (const accepting of values) {
        const { id, kind } = accepting.suggestion;
        if (!now.suggestions.some((each) => each.id === id && each.state === 'suggested')) continue;
        const step = await writeValue(accepting);
        if (stopsAll(step)) return step;
        const message = messageOf(step);
        takenValues.push({
          what: kindWords[kind],
          ...(message === undefined ? {} : { problem: message }),
        });
      }
      const tagsTaken = await acceptWaiting(now);
      if (tagsTaken.kind !== 'taken') return tagsTaken;
      const fieldsTaken = await acceptEmpty(now, fieldDrafts);
      if (fieldsTaken.kind !== 'taken') return fieldsTaken;
      noteThat(
        summaryOf({ values: takenValues, tags: tagsTaken.taken, fields: fieldsTaken.taken }),
      );
      return done;
    });

  return {
    ...tags,
    ...fields,
    ...undos,
    shown,
    busy,
    problem: problemShown,
    note,
    closeNote,
    accept,
    acceptAll,
    reject,
  };
}
