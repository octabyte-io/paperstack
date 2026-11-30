'use client';

import { cn } from '@paperstack/ui/lib/cn';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@paperstack/ui/components/dropdown-menu';
import { Pencil, Trash2 } from 'lucide-react';
import { MoreMenuTrigger } from '@/components/more-menu-trigger';
import Link from 'next/link';
import type { TagColor } from '@/tag-colors';
import { documentCountLabel } from '@/named-items';
import { type Tag, tagFilterAddress } from '@/tag-list';
import { TagChip } from './tag-chip';
import { TagColorMenu } from './tag-color-menu';

/** The table's grid: tag and document count, plus a narrow column for the ⋯ menu when `manage`. */
export const columnsOf = (manage: boolean) =>
  cn(
    'grid items-center gap-x-4',
    manage
      ? 'grid-cols-[minmax(0,1fr)_auto_2rem] md:grid-cols-[minmax(0,1fr)_160px_2rem]'
      : 'grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_160px]',
  );

/**
 * How a tag's row lets its viewer change it: rename from the name, recolor from the dot, delete
 * from the ⋯ menu.
 */
interface TagRowManage {
  onRename: () => void;
  onRecolor: (color: TagColor) => void;
  onDelete: () => void;
  /** Why the last recolor failed, if it did. */
  note: string | undefined;
}

/**
 * One tag in the table: its chip and how many documents carry it, opening those documents (even
 * none). With `manage`, the color dot opens the 12 colors, the chip opens the rename row and the ⋯
 * menu offers Delete.
 */
export function TagRow({
  tag,
  fresh,
  manage,
}: {
  tag: Tag;
  fresh: boolean;
  manage?: TagRowManage;
}) {
  return (
    <div
      role="row"
      data-tag={tag.id}
      className={cn(
        columnsOf(manage !== undefined),
        'border-b border-line px-4 py-2.5 last:border-b-0 hover:bg-hover sm:px-5',
        fresh && 'animate-fresh',
      )}
    >
      <div role="cell" className="flex min-w-0 items-center gap-2">
        {manage ? (
          <>
            <TagColorMenu name={tag.name} color={tag.color} onPick={manage.onRecolor} />
            <button
              type="button"
              aria-label={`Rename ${tag.name}`}
              title="Rename"
              onClick={manage.onRename}
              className="group flex min-w-0 items-center gap-1.5 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <TagChip name={tag.name} color={tag.color} />
              <Pencil
                aria-hidden
                className="size-3.5 shrink-0 text-ink-3 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
              />
            </button>
          </>
        ) : (
          <TagChip name={tag.name} color={tag.color} />
        )}
      </div>
      <div
        role="cell"
        className={cn(
          'text-right text-sm tabular-nums md:text-left',
          tag.documentCount === 0 ? 'text-ink-3' : 'text-ink-2',
        )}
      >
        <Link href={tagFilterAddress(tag.id)} className="hover:text-ink hover:underline">
          {documentCountLabel(tag.documentCount)}
        </Link>
      </div>
      {manage && (
        <div role="cell" className="flex justify-end">
          <TagMoreMenu name={tag.name} onDelete={manage.onDelete} />
        </div>
      )}
      {manage?.note && (
        <p role="alert" className="col-span-full mt-1 pl-8 text-xs text-danger">
          {manage.note}
        </p>
      )}
    </div>
  );
}

/** A tag's ⋯ menu (glass, a frame element), offering Delete. */
function TagMoreMenu({ name, onDelete }: { name: string; onDelete: () => void }) {
  return (
    <DropdownMenu>
      <MoreMenuTrigger name={name} />
      <DropdownMenuContent align="end" className="min-w-36">
        <DropdownMenuItem danger onClick={onDelete}>
          <Trash2 aria-hidden />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
