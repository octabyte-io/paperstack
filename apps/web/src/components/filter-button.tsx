'use client';

import { cn } from '@paperstack/ui/lib/cn';
import { ChevronDown } from 'lucide-react';
import { type ReactNode, useId, useRef } from 'react';
import { FilterDropDown } from '@/components/documents/filter-drop-down';
import { usePhone } from '@/components/use-phone';

/**
 * One button of a page's filter row, `label` ▾, looking active while its filter holds anything
 * (`active`). While `open`, it shows a glass drop-down under it (a sheet from the bottom on phones,
 * titled `name`) holding `children`. A click on it, Esc, a click outside or the phone's scrim ask
 * `onOpenChange` to open or close it; Esc puts the focus back on the button.
 */
export function FilterButton({
  name,
  label,
  active,
  open,
  onOpenChange,
  children,
}: {
  name: string;
  label: string;
  active: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const phone = usePhone();
  const frame = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const menuId = useId();

  return (
    <div
      ref={frame}
      className="shrink-0"
      onKeyDown={(event) => {
        // A step of the menu that took Esc itself (going back) keeps it open.
        if (event.key !== 'Escape' || !open || event.defaultPrevented) return;
        event.preventDefault();
        onOpenChange(false);
        button.current?.focus();
      }}
      onBlur={(event) => {
        const to = event.relatedTarget;
        // The drop-down is in a portal, outside the frame: found by its mark.
        const inside =
          to instanceof Element &&
          (frame.current?.contains(to) === true || to.closest('[data-filter-sheet]') !== null);
        if (!inside && open) onOpenChange(false);
      }}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-active={active || undefined}
        onClick={() => {
          onOpenChange(!open);
        }}
        className={cn(
          'inline-flex h-8 max-w-64 items-center gap-1 rounded-ctl border px-3 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
          active
            ? 'border-accent/50 bg-accent/10 text-ink hover:bg-accent/15'
            : 'border-line bg-surface text-ink-2 hover:bg-hover hover:text-ink',
        )}
      >
        <span className="truncate">{label}</span>
        <ChevronDown aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
      </button>
      {open && (
        <FilterDropDown
          phone={phone}
          field={button}
          sheet={sheet}
          label={name}
          at={0}
          onClose={() => {
            onOpenChange(false);
          }}
        >
          <div id={menuId}>{children}</div>
        </FilterDropDown>
      )}
    </div>
  );
}
