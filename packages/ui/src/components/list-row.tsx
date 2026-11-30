'use client';

import type { ComponentProps } from 'react';

/**
 * One row of a list whose rows open details: clicking it, or Enter on it (rows are tabbable),
 * calls `onOpen`. The `open` row (shown in the details panel) stays highlighted. Lay out its cells
 * with `className` (a grid or flex); other props, such as `data-*`, go on the row.
 */
export function ListRow({
  onOpen,
  open = false,
  className = '',
  ...props
}: {
  onOpen: () => void;
  open?: boolean;
} & Omit<ComponentProps<'div'>, 'onClick' | 'onKeyDown' | 'role' | 'tabIndex'>) {
  return (
    <div
      role="row"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target === event.currentTarget) onOpen();
      }}
      className={`cursor-pointer border-b border-line px-4 py-3 outline-none last:border-b-0 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-inset sm:px-5 ${open ? 'bg-selected' : 'hover:bg-hover'} ${className}`}
      {...props}
    />
  );
}
