'use client';

import { Menu as MenuPrimitive } from '@base-ui/react/menu';
import type { ReactNode } from 'react';

/** Where an anchored pop-over opens: beside an element, or at a point on the screen (`x`, `y`). */
export type MenuAnchor = Element | { x: number; y: number };

/** `anchor` as the pop-over positioner takes it: a point becomes an empty box at that point. */
export function anchorOf(anchor: MenuAnchor) {
  if (anchor instanceof Element) return anchor;
  const { x, y } = anchor;
  const box = { x, y, top: y, left: x, right: x, bottom: y, width: 0, height: 0 };
  return { getBoundingClientRect: () => box };
}

/**
 * A glass menu with no button of its own, opened by its caller (`open`) beside `anchor`, such as
 * the spot right-clicked: `children` are its items (the dropdown menu's items and separators). With
 * `sheet` (phones) it rises from the bottom edge as a sheet over a scrim instead, with `label` on
 * top. `label` names it everywhere. A tall menu scrolls inside, with the thin scrollbar. Esc, a
 * click outside or picking an item asks to close (`onClose`); a right-click on it shows no browser
 * menu.
 */
export function AnchoredMenu({
  open,
  anchor,
  label,
  sheet = false,
  onClose,
  children,
}: {
  open: boolean;
  anchor: MenuAnchor | undefined;
  label: string;
  sheet?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <MenuPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <MenuPrimitive.Portal>
        {sheet && (
          <MenuPrimitive.Backdrop className="fixed inset-0 z-50 bg-scrim transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        )}
        <MenuPrimitive.Positioner
          anchor={anchor && anchorOf(anchor)}
          side="bottom"
          align="start"
          sideOffset={4}
          // As a sheet it sits on the bottom edge instead of beside its anchor.
          className={
            sheet
              ? 'fixed! inset-x-0! top-auto! bottom-0! isolate z-50 transform-none! outline-none'
              : 'isolate z-50 outline-none'
          }
        >
          <MenuPrimitive.Popup
            aria-label={label}
            data-sheet={sheet || undefined}
            onContextMenu={(event) => {
              event.preventDefault();
            }}
            className={
              sheet
                ? 'flex max-h-[min(70dvh,32rem)] flex-col overflow-y-auto rounded-t-panel glass-strong p-2 pb-4 text-ink shadow-2xl outline-none'
                : 'max-h-(--available-height) min-w-52 origin-(--transform-origin) overflow-y-auto rounded-pop glass-strong p-1 text-ink shadow-xl outline-none'
            }
          >
            {sheet && (
              <p className="truncate px-2.5 pt-2 pb-2 text-base font-semibold" title={label}>
                {label}
              </p>
            )}
            {children}
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}
