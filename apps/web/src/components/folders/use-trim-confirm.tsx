'use client';

import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { useRef, useState } from 'react';
import type { TrimWarning } from '@/move-trim';

/**
 * Asks before a move that takes people off limited documents, once the api has refused it with
 * `409 people_would_lose_access`: `confirm(warning)` shows the warning in a small pop-up, a line
 * per document, and answers `true` on Move anyway, `false` on Cancel or Esc. Render `dialog` once.
 */
export function useTrimConfirm() {
  const [shown, setShown] = useState<{ open: boolean; warning: TrimWarning }>({
    open: false,
    warning: { question: '', lines: [] },
  });
  const answer = useRef<(yes: boolean) => void>(undefined);
  const close = (yes: boolean) => {
    setShown((last) => ({ ...last, open: false }));
    answer.current?.(yes);
    answer.current = undefined;
  };
  const [first, ...more] = shown.warning.lines;
  return {
    confirm: (warning: TrimWarning) =>
      new Promise<boolean>((resolve) => {
        answer.current = resolve;
        setShown({ open: true, warning });
      }),
    dialog: (
      <ConfirmDialog
        open={shown.open}
        question={shown.warning.question}
        confirmLabel="Move anyway"
        onConfirm={() => {
          close(true);
        }}
        onCancel={() => {
          close(false);
        }}
      >
        {more.length === 0 ? (
          first
        ) : (
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {shown.warning.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </ConfirmDialog>
    ),
  };
}
