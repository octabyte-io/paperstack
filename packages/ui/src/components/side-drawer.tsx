'use client';

import { Dialog } from '@base-ui/react/dialog';
import { Menu, X } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * On phones: the ☰ button that opens the sidebar as a floating glass drawer from the left. Escape, a
 * click outside or the close button shuts it. Hidden from `md` up, where the sidebar is always shown.
 */
export function SideDrawer({ header, children }: { header: ReactNode; children: ReactNode }) {
  return (
    <Dialog.Root>
      <Dialog.Trigger
        aria-label="Open the menu"
        className="grid size-9 shrink-0 place-items-center rounded-ctl border glass outline-none focus-visible:ring-2 focus-visible:ring-accent/50 md:hidden"
      >
        <Menu className="size-4" strokeWidth={1.75} />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-scrim md:hidden" />
        <Dialog.Popup className="fixed inset-y-3 left-3 z-50 flex w-72 max-w-[calc(100vw-1.5rem)] flex-col overflow-y-auto rounded-panel glass-strong p-2.5 text-ink shadow-2xl outline-none md:hidden">
          <div className="mb-3 flex items-center justify-between px-1.5 pt-1">
            <Dialog.Title render={<div />}>{header}</Dialog.Title>
            <Dialog.Close
              aria-label="Close the menu"
              className="grid size-8 place-items-center rounded-ctl outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <X className="size-4" strokeWidth={1.75} />
            </Dialog.Close>
          </div>
          <div className="flex flex-1 flex-col">{children}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
