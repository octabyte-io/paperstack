'use client';

import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { Toast } from '@paperstack/ui/components/toast';

/**
 * A toast after a change to who has access, as the folder panel and a document's section show
 * it: a done change (Undo while it has one, spinning while it runs), or why a change failed.
 */
export type ShownToast =
  { key: number; line: string; undo?: unknown; busy: boolean } | { key: number; error: string };

/** The toast after a change: its line with Undo, or why it failed, in red. */
function AccessToastView<T extends ShownToast>({
  toast,
  onUndo,
  onClose,
}: {
  toast: T | undefined;
  onUndo: (toast: T) => void;
  onClose: () => void;
}) {
  if (toast === undefined) return null;
  if ('error' in toast)
    return (
      <Toast key={toast.key} tone="error" onClose={onClose}>
        {toast.error}
      </Toast>
    );
  return (
    <Toast
      key={toast.key}
      onClose={onClose}
      actions={
        toast.undo
          ? [
              {
                label: 'Undo',
                busy: toast.busy,
                onClick: () => {
                  onUndo(toast);
                },
              },
            ]
          : []
      }
    >
      {toast.line}
    </Toast>
  );
}

/**
 * What a change to who has access answers with, wherever it is made: the confirm asked before a
 * change that takes access away (until `answer`), and the toast after it, with Undo.
 */
export function AccessAnswers<T extends ShownToast>({
  steps,
}: {
  steps: {
    asking: { question: string; lines: string[]; confirm: string } | undefined;
    answer: (yes: boolean) => void;
    toast: T | undefined;
    undo: (toast: T) => void;
    closeToast: () => void;
  };
}) {
  const { asking, answer } = steps;
  return (
    <>
      <ConfirmDialog
        open={asking !== undefined}
        question={asking?.question ?? ''}
        confirmLabel={asking?.confirm ?? ''}
        danger
        onConfirm={() => {
          answer(true);
        }}
        onCancel={() => {
          answer(false);
        }}
      >
        {asking?.lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </ConfirmDialog>
      <AccessToastView toast={steps.toast} onUndo={steps.undo} onClose={steps.closeToast} />
    </>
  );
}
