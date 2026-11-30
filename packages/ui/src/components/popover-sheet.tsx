'use client';

import { Popover } from '@base-ui/react/popover';
import type { ReactNode } from 'react';
import { anchorOf, type MenuAnchor } from './anchored-menu';

/**
 * A button that opens a glass pop-over under it (a sheet rising from the bottom, over a scrim, on
 * phones), holding `children`: for picking from many things at once, such as tags. `title` names
 * it (shown only on phones; read out everywhere). Esc or a click outside closes it. Without a
 * `trigger` there is no button: its caller opens it beside `anchor` (such as a row menu's spot).
 */
export function PopoverSheet({
  trigger,
  anchor,
  triggerClassName,
  triggerLabel,
  title,
  open,
  onOpenChange,
  children,
}: {
  /** What the button shows, such as "Tags ▾"; none for a pop-over its caller opens. */
  trigger?: ReactNode;
  /** Where a pop-over with no button opens. */
  anchor?: MenuAnchor | undefined;
  triggerClassName?: string;
  /** The button's name when what it shows doesn't say what it opens. */
  triggerLabel?: string;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      {trigger !== undefined && (
        <Popover.Trigger className={triggerClassName} aria-label={triggerLabel}>
          {trigger}
        </Popover.Trigger>
      )}
      <Popover.Portal>
        <Popover.Backdrop className="fixed inset-0 z-50 bg-scrim transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none md:hidden" />
        <Popover.Positioner
          anchor={anchor && anchorOf(anchor)}
          side="bottom"
          align="start"
          sideOffset={6}
          // On phones the sheet sits on the bottom edge instead of under its button.
          className="isolate z-50 outline-none max-md:fixed! max-md:inset-x-0! max-md:top-auto! max-md:bottom-0! max-md:transform-none!"
        >
          <Popover.Popup className="flex max-h-[min(70dvh,32rem)] flex-col overflow-hidden rounded-t-panel glass-strong text-ink shadow-2xl transition-[translate,opacity] duration-150 outline-none data-ending-style:translate-y-2 data-ending-style:opacity-0 data-starting-style:translate-y-2 data-starting-style:opacity-0 motion-reduce:transition-none md:max-h-(--available-height) md:w-96 md:rounded-pop md:shadow-xl">
            <Popover.Title className="px-4 pt-4 text-base font-semibold md:sr-only">
              {title}
            </Popover.Title>
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
