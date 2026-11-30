'use client';

import { Dialog } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { buttonVariants } from './button';

/**
 * A large window floating over the dimmed page, to look at one thing (a document's file) without
 * leaving it; it fills the screen on phones. Only its frame is glass: a top bar with an `icon`, the
 * `title` and a short `subtitle` (hidden on phones), then `actions` (buttons such as Download) and
 * the close button; `children` sit on a solid inside. Esc, the close button or a click on the dimmed
 * page calls `onClose`. Focus stays inside while it is open. `panel` is a `FloatingPanel` on the
 * `viewer` layer floating over it (such as the document's details); while `panelOpen` the window
 * carries `data-panel-open`, so its keys can tell a panel is over it.
 */
export function FloatingViewer({
  open,
  onClose,
  label,
  icon,
  title,
  subtitle,
  actions,
  closeLabel,
  closeTitle,
  panel,
  panelOpen = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** The window's accessible name ("Preview of Invoice"). */
  label: string;
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** The close button's accessible name ("Close preview"). */
  closeLabel: string;
  /** The close button's tooltip ("Close (Esc)"). */
  closeTitle: string;
  panel?: ReactNode;
  panelOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-scrim backdrop-blur-[2px] transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <Dialog.Popup
          aria-label={label}
          data-panel-open={panelOpen ? '' : undefined}
          className="fixed inset-0 z-50 flex flex-col overflow-hidden glass text-ink shadow-2xl transition-[scale,opacity] duration-150 ease-out outline-none data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0 motion-reduce:transition-none md:inset-x-10 md:inset-y-6 md:rounded-panel md:border lg:inset-x-20"
        >
          <div className="flex h-14 shrink-0 items-center gap-2 px-3 sm:gap-3">
            {icon}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{title}</div>
              {subtitle !== undefined && (
                <div className="hidden truncate text-xs text-ink-3 sm:block">{subtitle}</div>
              )}
            </div>
            {actions}
            <Dialog.Close
              aria-label={closeLabel}
              title={closeTitle}
              aria-keyshortcuts="Escape"
              className={buttonVariants({ variant: 'ghost', size: 'icon' })}
            >
              <X className="size-4" strokeWidth={1.75} />
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 bg-surface-2 sm:mx-2 sm:mb-2 sm:rounded-xl sm:border sm:border-line">
            {children}
          </div>
          {panel}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
