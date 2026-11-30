'use client';

import { Dialog } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * A centred glass pop-up on desktop that rises from the bottom as a sheet on phones, as tall as
 * its contents: its title, a short line under it, a ×, then `children` and the `footer` buttons.
 * ×, Esc or a click outside asks to close (`onClose`) unless `busy`. The frame is glass; the caller
 * keeps its contents on a solid surface.
 */
export function SheetDialog({
  open,
  title,
  description,
  busy = false,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  /** What the pop-up is about (a document's title, say). */
  description?: string | undefined;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-scrim transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <Dialog.Popup className="fixed inset-x-0 bottom-0 z-50 flex max-h-[calc(100dvh-1rem)] flex-col overflow-y-auto rounded-t-panel glass-strong pb-4 text-ink shadow-2xl transition-[translate,opacity] duration-150 outline-none data-ending-style:translate-y-4 data-ending-style:opacity-0 data-starting-style:translate-y-4 data-starting-style:opacity-0 motion-reduce:transition-none md:inset-x-auto md:top-1/2 md:bottom-auto md:left-1/2 md:w-120 md:-translate-1/2 md:rounded-panel md:data-ending-style:-translate-1/2 md:data-starting-style:-translate-1/2">
          <div className="flex items-start gap-2 px-4 pt-4 pb-3">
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
              className="grid size-8 place-items-center rounded-ctl text-ink-2 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-50"
            >
              <X aria-hidden className="size-4" />
            </Dialog.Close>
          </div>
          {children}
          <div className="mt-4 flex justify-end gap-2 px-4">{footer}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
