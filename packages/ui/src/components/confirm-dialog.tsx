'use client';

import { AlertDialog } from '@base-ui/react/alert-dialog';
import { LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './button';

/**
 * A small centred glass pop-up that asks before doing something ("Sign out Chrome on Android?"),
 * with Cancel (or `cancelLabel`) and the action's button. Cancel, Esc or `onCancel` backs out; the action's button
 * calls `onConfirm` and shows a spinner while `busy`. A `danger` action that can't be taken back
 * gets a red button.
 */
export function ConfirmDialog({
  open,
  question,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  busy = false,
  danger = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  /** The question as the pop-up's title. */
  question: string;
  /** What will happen, under the question: a short line, or a few (a list may go here). */
  children?: ReactNode;
  /** The action's button text ("Sign out"). */
  confirmLabel: string;
  /** The backing-out button's text ("Keep going"); "Cancel" when not given. */
  cancelLabel?: string;
  busy?: boolean;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-scrim transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <AlertDialog.Popup className="fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] max-w-sm -translate-1/2 rounded-panel glass-strong p-5 text-ink shadow-2xl transition-[scale,opacity] duration-150 outline-none data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none">
          <AlertDialog.Title className="text-base font-semibold">{question}</AlertDialog.Title>
          {children && (
            <AlertDialog.Description render={<div />} className="mt-1.5 text-sm text-ink-2">
              {children}
            </AlertDialog.Description>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Close render={<Button />} disabled={busy}>
              {cancelLabel}
            </AlertDialog.Close>
            <Button
              variant={danger ? 'danger' : 'primary'}
              disabled={busy}
              focusableWhenDisabled
              onClick={onConfirm}
            >
              {busy && <LoaderCircle className="animate-spin" />}
              {confirmLabel}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
