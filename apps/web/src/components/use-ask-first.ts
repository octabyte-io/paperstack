'use client';

import { useState } from 'react';

/** The question on show, kept as asked even if things change while it is open, and what Yes does. */
interface Asking {
  open: boolean;
  question: string;
  then?: () => void;
}

/**
 * "Ask first" for a `ConfirmDialog`: `ask(question, then)` runs `then` at once when there is no
 * question, else shows the question and runs `then` only once it is confirmed. Spread `dialog`
 * into the dialog.
 */
export function useAskFirst() {
  const [asking, setAsking] = useState<Asking>({ open: false, question: '' });
  const dismiss = () => {
    setAsking((shown) => ({ ...shown, open: false }));
  };
  return {
    ask: (question: string | undefined, then: () => void) => {
      if (question === undefined) then();
      else setAsking({ open: true, question, then });
    },
    dialog: {
      open: asking.open,
      question: asking.question,
      onConfirm: () => {
        dismiss();
        asking.then?.();
      },
      onCancel: dismiss,
    },
  };
}
