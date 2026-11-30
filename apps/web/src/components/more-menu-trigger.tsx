'use client';

import { DropdownMenuTrigger } from '@paperstack/ui/components/dropdown-menu';
import { Ellipsis } from 'lucide-react';

const sizes = { row: 'size-7', header: 'size-8' } as const;

/**
 * The ⋯ button that opens a menu: at the end of a table row (a tag's, a field's: give its `name`,
 * read as "More for <name>") or in a panel header (`size: 'header'`, with its own `label`).
 */
export function MoreMenuTrigger({
  size = 'row',
  ...named
}: ({ name: string } | { label: string }) & { size?: keyof typeof sizes }) {
  return (
    <DropdownMenuTrigger
      aria-label={'label' in named ? named.label : `More for ${named.name}`}
      title="More"
      className={`grid ${sizes[size]} place-items-center rounded-ctl text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50 data-popup-open:bg-hover`}
    >
      <Ellipsis aria-hidden className="size-4" strokeWidth={1.75} />
    </DropdownMenuTrigger>
  );
}
