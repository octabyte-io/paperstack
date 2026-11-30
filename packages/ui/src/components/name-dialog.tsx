'use client';

import { Dialog } from '@base-ui/react/dialog';
import { LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { Button } from './button';
import { TextField } from './text-field';

interface NameDialogProps {
  open: boolean;
  /** The pop-up's title ("New folder"). */
  title: string;
  /** A short line under the title, such as where the thing goes ("In Invoices"). */
  description?: string;
  /** The name box starts with this ("" for something new). */
  initialName?: string;
  /** The action's button text ("Create"). */
  confirmLabel: string;
  busy?: boolean;
  /** What is wrong with the name, under the box; it goes as soon as the name is changed. */
  error?: string | undefined;
  /** The name as typed changed, so an error about the last one no longer applies. */
  onEdit?: () => void;
  /** Enter or the action's button, with the name as typed. */
  onSubmit: (name: string) => void;
  onCancel: () => void;
}

function NameForm({
  initialName = '',
  confirmLabel,
  busy = false,
  error,
  onEdit,
  onSubmit,
}: Omit<NameDialogProps, 'open' | 'title' | 'description' | 'onCancel'>) {
  const [name, setName] = useState(initialName);
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) onSubmit(name);
      }}
    >
      <TextField
        name="name"
        label="Name"
        className="mt-4"
        autoFocus
        autoComplete="off"
        value={name}
        error={error}
        onChange={(event) => {
          setName(event.target.value);
          onEdit?.();
        }}
      />
      <div className="mt-5 flex justify-end gap-2">
        <Dialog.Close render={<Button />} disabled={busy}>
          Cancel
        </Dialog.Close>
        <Button type="submit" variant="primary" disabled={busy} focusableWhenDisabled>
          {busy && <LoaderCircle className="animate-spin" />}
          {confirmLabel}
        </Button>
      </div>
    </form>
  );
}

/**
 * A small centred glass pop-up asking for one name ("New folder", "Rename folder"): a Name box
 * (starting on `initialName`), the problem with it when there is one, Cancel and the action's
 * button. Enter or the button hands the name to `onSubmit`; Cancel, Esc or a click outside backs
 * out unless `busy`. The box starts afresh each time the pop-up opens.
 */
export function NameDialog({ open, title, description, onCancel, ...form }: NameDialogProps) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && form.busy !== true) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-scrim transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] max-w-sm -translate-1/2 rounded-panel glass-strong p-5 text-ink shadow-2xl transition-[scale,opacity] duration-150 outline-none data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none">
          <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
          {description !== undefined && (
            <Dialog.Description className="mt-1 truncate text-sm text-ink-2">
              {description}
            </Dialog.Description>
          )}
          <NameForm {...form} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
