'use client';

import { Dialog } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { buttonVariants } from './button';

/** What a floating panel floats over: the page, or the floating viewer. */
export type PanelLayer = 'page' | 'viewer';

/**
 * How high each layer stacks: on the page under the floating viewer (`z-50`, with its backdrop),
 * over the viewer just above it.
 */
const layerOrder = { page: 'z-40', viewer: 'z-55' } as const satisfies Record<PanelLayer, string>;

/**
 * Side details (a document's details, later its preview, metadata or versions) on a glass panel
 * that floats in from the right over the content and never splits the page; almost full-screen on
 * phones. The page behind stays usable, so `open` can switch to other content while it is shown.
 * Esc or the close button calls `onClose`. `actions` (small icon buttons, such as Copy link: a
 * ghost icon `Button`, like the close button) sit in the header before the close button. On the
 * `viewer` layer it floats over a `FloatingViewer` (render it inside the viewer's `panel`).
 */
export function FloatingPanel({
  open,
  onClose,
  label,
  title,
  closeLabel,
  actions,
  layer = 'page',
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** The panel's accessible name ("Details for Invoice.pdf"). */
  label: string;
  /** The short header shown at the top ("Details"). */
  title: string;
  /** The close button's accessible name ("Close details"). */
  closeLabel: string;
  actions?: ReactNode;
  layer?: PanelLayer | undefined;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      modal={false}
      disablePointerDismissal
    >
      <Dialog.Portal>
        <Dialog.Popup
          aria-label={label}
          initialFocus
          className={`fixed inset-x-2 top-20 bottom-2 ${layerOrder[layer]} flex flex-col rounded-panel border glass text-ink shadow-2xl transition-[translate,opacity] duration-200 ease-out outline-none data-ending-style:translate-x-6 data-ending-style:opacity-0 data-starting-style:translate-x-6 data-starting-style:opacity-0 motion-reduce:transition-none md:inset-x-auto md:right-3 md:bottom-3 md:w-90`}
        >
          <div className="flex items-center gap-2 px-4 pt-3">
            <span className="text-xs font-medium tracking-wide text-ink-3 uppercase">{title}</span>
            <div className="ml-auto flex items-center gap-1">{actions}</div>
            <Dialog.Close
              aria-label={closeLabel}
              className={buttonVariants({ variant: 'ghost', size: 'icon' })}
            >
              <X className="size-4" strokeWidth={1.75} />
            </Dialog.Close>
          </div>
          {/* Marked as the panel's body: a sandboxed plugin section caps its height from it on phones. */}
          <div data-panel-body className="flex-1 overflow-y-auto px-4 pb-4">
            {children}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
