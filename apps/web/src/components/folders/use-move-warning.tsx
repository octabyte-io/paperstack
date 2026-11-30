'use client';

import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { useState } from 'react';
import type { MoveWarning } from '@/move-warning';

/** The warning on show, kept as asked, with what Move and Cancel do. */
interface Asking {
  open: boolean;
  warning: MoveWarning;
  then?: () => void;
  backOut?: () => void;
}

/**
 * Asks before a move that changes who sees what moves: `ask(warning, then, backOut)` runs `then`
 * at once when there is no warning, else shows it in a small pop-up and runs `then` on Move, or
 * `backOut` on Cancel or Esc. Render `dialog` once, inside the pop-up the move is picked in (so Esc
 * closes only the warning).
 */
export function useMoveWarning() {
  const [asking, setAsking] = useState<Asking>({
    open: false,
    warning: { question: '', line: '' },
  });
  const dismiss = () => {
    setAsking((shown) => ({ ...shown, open: false }));
  };
  return {
    ask: (warning: MoveWarning | undefined, then: () => void, backOut?: () => void) => {
      if (warning === undefined) then();
      else setAsking({ open: true, warning, then, ...(backOut && { backOut }) });
    },
    dialog: (
      <ConfirmDialog
        open={asking.open}
        question={asking.warning.question}
        confirmLabel="Move"
        onConfirm={() => {
          dismiss();
          asking.then?.();
        }}
        onCancel={() => {
          dismiss();
          asking.backOut?.();
        }}
      >
        {asking.warning.line}
      </ConfirmDialog>
    ),
  };
}
