'use client';

import { useCallback, useState } from 'react';

/** What came of one change to who has access: the access after it, or why not. */
type StepOutcome<Access> = { kind: 'done'; access: Access } | { kind: 'failed'; why: string };

/** One change to send: what it does, the toast's line once done, and the change that undoes it. */
export interface AccessStep<Access> {
  send: () => Promise<StepOutcome<Access>>;
  line: string;
  /** Whether the page must follow it (what the tree, lists or titles show changes with it). */
  refreshes?: true;
  undo?: AccessStep<Access> | undefined;
}

/** The toast on show: a done change (with Undo while it has one), or why a change failed. */
type StepToast<Access> =
  | { key: number; line: string; undo?: AccessStep<Access> | undefined; busy: boolean }
  | { key: number; error: string };

/** The confirm on show before a change that takes access away. */
interface AccessAsking {
  question: string;
  lines: string[];
  confirm: string;
  then: () => void;
}

/**
 * Sends changes to who has access one step at a time, as the folder panel and a document's
 * section both do: `run` sends a step and, once done, hands the access after it to `onDone` and
 * shows a toast with Undo (the step's `undo`, sent the same way, with no toast of its own); a
 * failed step shows why instead. `ask` holds a confirm until `answer`.
 */
export function useAccessSteps<Access>(onDone: (access: Access, step: AccessStep<Access>) => void) {
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<StepToast<Access>>();
  const [asking, setAsking] = useState<AccessAsking>();
  const nextKey = (last: StepToast<Access> | undefined) => (last?.key ?? 0) + 1;

  /** Sends `step`; once done shows the access after it, with a toast (and Undo unless `undoing`). */
  const save = async (step: AccessStep<Access>, undoing = false): Promise<string | undefined> => {
    setBusy(true);
    const outcome = await step.send();
    setBusy(false);
    if (outcome.kind === 'failed') return outcome.why;
    onDone(outcome.access, step);
    if (!undoing)
      setToast((last) => ({ key: nextKey(last), line: step.line, undo: step.undo, busy: false }));
    return undefined;
  };
  const run = (step: AccessStep<Access>) => {
    void save(step).then((why) => {
      if (why !== undefined) setToast((last) => ({ key: nextKey(last), error: why }));
    });
  };
  const undo = (shownToast: StepToast<Access>) => {
    if (!('line' in shownToast) || !shownToast.undo) return;
    const step = shownToast.undo;
    setToast({ ...shownToast, busy: true });
    void save(step, true).then((why) => {
      setToast(why === undefined ? undefined : { key: shownToast.key + 1, error: why });
    });
  };
  const closeToast = useCallback(() => {
    setToast(undefined);
  }, []);
  return {
    busy,
    run,
    toast,
    undo,
    closeToast,
    asking,
    ask: setAsking,
    answer: (yes: boolean) => {
      setAsking(undefined);
      if (yes) asking?.then();
    },
  };
}
