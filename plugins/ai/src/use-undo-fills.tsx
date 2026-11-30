// Undoing the values AI filled in itself, from the "Filled in automatically" card of the "AI
// suggestions" section (see `GLOSSARY.md`), on the steps the section's decisions share (see
// `decision-steps.ts`). Undo first asks the `suggestions` call again, so a line someone undid in
// another tab, or whose value was changed since, changes nothing and says so; then puts the value
// back on the document through the section's `api`, as the person who clicked (ADR 0123): a title
// to the one it replaced, a description or a field emptied, a tag taken off; then records it with
// the `undo` call, which marks the line undone and its value rejected. A write that fails leaves
// the line as it was, with a plain message. "Undo all" undoes every line still undoable so, one by
// one, then sums up in the card's status line what it undid and what it skipped, and why: "Undid
// 6. Skipped 1: Title was changed since."
import { useState } from 'react';

import {
  type DecisionSteps,
  done,
  problem,
  refusalOf,
  type Step,
  stopsAll,
  whyRefused,
} from './decision-steps.js';
import { fillKindOf, fillName } from './fill-kinds.js';
import { alreadyUndoneLine, capital, changedSinceLine } from './undo-lines.js';
import type { ShownFill } from './use-suggestions.js';

/** What undoing gives the section. */
export interface FillUndos {
  /** Puts `fill`'s value back on the document as the person, then records it undone. */
  readonly undo: (fill: ShownFill) => Promise<void>;
  /** Undoes every line still undoable, one by one, then sums it up in `undoStatus`. */
  readonly undoAll: () => Promise<void>;
  /** What the last "Undo all" did, for the card's status line; none before one. */
  readonly undoStatus: string | undefined;
}

/** Whether `fill` may still be undone: filled, and the document still holds its value. */
export const undoable = (fill: ShownFill) => fill.state === 'filled' && !fill.changedSince;

/** Why `fill` can't be undone: changed since, as "Undo all" sums it up. */
const changedSince = (fill: ShownFill) => `${capital(fillName(fill))} was changed since.`;

/** Each api refusal of a write the section words itself, by its code. */
const writeRefusals: Readonly<Record<string, Step>> = {
  level_too_low: { kind: 'cantEdit' },
  not_allowed: { kind: 'cantEdit' },
};

/** Why putting `fill`'s value back failed with `error`. */
const writeProblem = (fill: ShownFill) => (error: unknown) =>
  writeRefusals[refusalOf(error)?.code ?? ''] ??
  problem(`Couldn’t undo ${fillName(fill)}: ${whyRefused(error)}`);

/** Undoing filled lines on the section's shared `steps`. */
export function useFillUndos(steps: DecisionSteps): FillUndos {
  const { props, alone, fresh: askAgain, show, recordUndo, refusedWrite } = steps;
  const { document, api, refresh } = props;
  const [undoStatus, setUndoStatus] = useState<string>();

  /** Puts `fill`'s value back on the document as the person, then records it undone. */
  const undoOne = async (fill: ShownFill): Promise<Step> => {
    try {
      await fillKindOf(fill).putBack(api, document.id, fill);
    } catch (error) {
      return refusedWrite(error, writeProblem(fill));
    }
    refresh();
    return recordUndo(fill.id);
  };

  const undo = (fill: ShownFill) =>
    alone(async () => {
      setUndoStatus(undefined);
      const fresh = await askAgain();
      if (fresh.kind !== 'answered') return fresh.step;
      const now = (fresh.answer.filled ?? []).find((each) => each.id === fill.id);
      if (now === undefined || !undoable(now)) {
        show(fresh.answer);
        if (now?.state === 'undone') return problem(alreadyUndoneLine);
        return problem(changedSinceLine(fillName(fill)));
      }
      return undoOne(now);
    });

  const undoAll = () =>
    alone(async () => {
      setUndoStatus(undefined);
      const fresh = await askAgain();
      if (fresh.kind !== 'answered') return fresh.step;
      show(fresh.answer);
      let undid = 0;
      const skipped: string[] = [];
      for (const fill of fresh.answer.filled ?? []) {
        if (fill.state !== 'filled') continue;
        if (!undoable(fill)) {
          skipped.push(changedSince(fill));
          continue;
        }
        const step = await undoOne(fill);
        if (stopsAll(step)) return step;
        if (step.kind === 'problem') skipped.push(step.message);
        else undid += 1;
      }
      const sum = undid === 0 ? 'Nothing was undone.' : `Undid ${String(undid)}.`;
      setUndoStatus(
        skipped.length === 0
          ? sum
          : `${sum} Skipped ${String(skipped.length)}: ${skipped.join(' ')}`,
      );
      return done;
    });

  return { undo, undoAll, undoStatus };
}
