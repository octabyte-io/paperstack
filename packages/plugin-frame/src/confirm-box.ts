// The SDK's `ConfirmDialog` as a sandboxed section shows it (ADR 0106): a box inside the frame,
// laid out like `InlineConfirm`'s question with its answers wrapping, never a pop-up over the page,
// so a plugin's words never look like PaperStack's own. It takes the very props `ConfirmDialog`
// does. When the frame is at its height cap and scrolls, the box is scrolled into view inside the
// frame only.
import { Button, type ConfirmDialog } from '@octabyte-io/paperstack-plugin-sdk/ui';
import { createElement, Fragment, useEffect, useRef } from 'react';

/** The props of the SDK's `ConfirmDialog`, the very same. */
type ConfirmProps = Parameters<typeof ConfirmDialog>[0];

/** Scrolls the frame's own page, never its parent's, so all of `box` shows when it can. */
function scrollIntoFrame(box: HTMLElement): void {
  const page = document.scrollingElement;
  if (!page) return;
  const { top, bottom } = box.getBoundingClientRect();
  if (bottom > window.innerHeight) page.scrollTop += Math.min(bottom - window.innerHeight, top);
  else if (top < 0) page.scrollTop += top;
}

/** The confirm box: the question, what will happen, and the backing-out and acting answers. */
export const ConfirmBox: typeof ConfirmDialog = ({
  open,
  question,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  busy = false,
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmProps) => {
  const boxRef = useRef<HTMLDivElement>(null);

  // Asking moves focus to the safe answer, as `InlineConfirm` does.
  useEffect(() => {
    if (!open || !boxRef.current) return;
    scrollIntoFrame(boxRef.current);
    // The safe answer comes first.
    boxRef.current.querySelector('button')?.focus();
  }, [open]);

  if (!open) return createElement(Fragment);
  return createElement(
    'div',
    {
      ref: boxRef,
      role: 'alertdialog',
      'aria-label': question,
      className: `rounded-ctl border p-3 ${danger ? 'border-danger/30 bg-danger/10' : 'border-line bg-surface-2'}`,
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !busy) onCancel();
      },
    },
    createElement('p', { className: 'text-sm font-medium' }, question),
    children !== undefined &&
      createElement('div', { className: 'mt-0.5 text-sm text-ink-2' }, children),
    createElement(
      'div',
      { className: 'mt-3 flex flex-wrap justify-end gap-2' },
      createElement(Button, { disabled: busy, onClick: onCancel }, cancelLabel),
      createElement(
        Button,
        { variant: danger ? 'danger' : 'primary', disabled: busy, onClick: onConfirm },
        busy &&
          createElement('span', {
            'aria-hidden': true,
            className:
              'size-4 animate-spin rounded-full border-2 border-current border-t-transparent',
          }),
        confirmLabel,
      ),
    ),
  );
};
