'use client';

import { Dialog } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * A tall centred glass pop-up for picking a place, such as "Move to…" (a full-height sheet rising
 * from the bottom on phones): its title, a short line under it, a × and then `children` (such as a
 * search box, a {@link PickerList} and the buttons), which fill the rest as a column. ×, Esc or a
 * click outside backs out (`onCancel`) unless `busy`.
 */
export function PickerDialog({
  open,
  title,
  description,
  busy = false,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  /** What is being placed ("Folder “Acme Corp”"). */
  description?: string | undefined;
  busy?: boolean;
  onCancel: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-scrim transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <Dialog.Popup className="fixed inset-x-0 bottom-0 z-50 flex h-[calc(100dvh-1rem)] flex-col rounded-t-panel glass-strong text-ink shadow-2xl transition-[translate,opacity] duration-150 outline-none data-ending-style:translate-y-4 data-ending-style:opacity-0 data-starting-style:translate-y-4 data-starting-style:opacity-0 motion-reduce:transition-none md:inset-x-auto md:top-1/2 md:bottom-auto md:left-1/2 md:h-[min(560px,80vh)] md:w-120 md:-translate-1/2 md:rounded-panel md:data-ending-style:-translate-1/2 md:data-starting-style:-translate-1/2">
          <div className="flex items-start gap-2 px-4 pt-4">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
              {description !== undefined && (
                <Dialog.Description className="truncate text-sm text-ink-2">
                  {description}
                </Dialog.Description>
              )}
            </div>
            <Dialog.Close
              aria-label="Close"
              disabled={busy}
              className="grid size-8 place-items-center rounded-ctl text-ink-2 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <X aria-hidden className="size-4" />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
