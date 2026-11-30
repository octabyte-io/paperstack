'use client';

import { CircleAlert, CircleCheck, LoaderCircle, X } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Button, buttonVariants } from './button';

/** The look of a toast's own buttons and links. */
const actionLook = 'px-2.5 text-accent hover:text-accent';

/**
 * A button on a toast, such as Undo, with a spinner while `busy`; or, with `href`, a link that
 * looks the same, such as "See run".
 */
type ToastAction =
  | { label: string; onClick: () => void; busy?: boolean; href?: undefined }
  | { label: string; href: string; onClick?: undefined; busy?: undefined };

/**
 * A short note floating at the bottom of the screen that something worked ("Report.pdf uploaded")
 * or, with `tone="error"`, that it didn't, on dense glass; up to two lines on a narrow screen. It
 * can carry `actions` buttons before its × ("Moved to trash · Undo", "Moved … · Open folder · Undo"). It closes by itself after
 * `closeAfterMs`, or at once with its × button. It sits above the floating details panel and the
 * upload panel (so a toast from the panel is never hidden under it on a phone) but under dialogs. In
 * the browser it renders on `document.body`, so a glass bar or panel around its caller can't move
 * or clip it.
 */
export function Toast({
  children,
  onClose,
  tone = 'success',
  closeAfterMs = 6000,
  actions = [],
}: {
  children: ReactNode;
  onClose: () => void;
  tone?: 'success' | 'error';
  closeAfterMs?: number;
  /** Things to do about the note, such as Undo; the caller closes the toast when one is done. */
  actions?: readonly ToastAction[];
}) {
  useEffect(() => {
    const timer = setTimeout(onClose, closeAfterMs);
    return () => {
      clearTimeout(timer);
    };
  }, [onClose, closeAfterMs]);

  // Layers: bars, floating panels and the upload panel z-40 < toasts z-45 < dialogs and menus z-50.
  const toast = (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className="fixed inset-x-3 bottom-20 z-45 flex items-center gap-3 rounded-pop glass-strong py-2 pr-2 pl-4 text-sm text-ink shadow-xl sm:inset-x-auto sm:bottom-6 sm:left-1/2 sm:max-w-md sm:-translate-x-1/2"
    >
      {tone === 'error' ? (
        <CircleAlert aria-hidden className="size-4 shrink-0 text-danger" strokeWidth={1.75} />
      ) : (
        <CircleCheck aria-hidden className="size-4 shrink-0 text-success" strokeWidth={1.75} />
      )}
      <span className="line-clamp-2 min-w-0 flex-1 wrap-break-word">{children}</span>
      {actions.map((action) =>
        action.href === undefined ? (
          <Button
            key={action.label}
            variant="ghost"
            disabled={action.busy}
            onClick={action.onClick}
            className={actionLook}
          >
            {action.busy && <LoaderCircle aria-hidden className="animate-spin" />}
            {action.label}
          </Button>
        ) : (
          <a
            key={action.label}
            href={action.href}
            className={buttonVariants({ variant: 'ghost', className: actionLook })}
          >
            {action.label}
          </a>
        ),
      )}
      <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
        <X strokeWidth={1.75} />
      </Button>
    </div>
  );
  return typeof document === 'undefined' ? toast : createPortal(toast, document.body);
}

/**
 * Shows a {@link Toast} with `message` from anywhere, outside any component (a plugin section's
 * `toast()`): drawn on the page by itself until it closes.
 */
export function showToast(
  message: string,
  { tone = 'success' }: { tone?: 'success' | 'error' } = {},
): void {
  const holder = document.createElement('div');
  document.body.append(holder);
  const root = createRoot(holder);
  const close = () => {
    root.unmount();
    holder.remove();
  };
  root.render(
    <Toast tone={tone} onClose={close}>
      {message}
    </Toast>,
  );
}
