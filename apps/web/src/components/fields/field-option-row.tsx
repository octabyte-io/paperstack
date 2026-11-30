'use client';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@paperstack/ui/components/dropdown-menu';
import { cn } from '@paperstack/ui/lib/cn';
import { ArrowDown, ArrowUp, Palette, Pencil, Trash2 } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
import { DragGrip, dropTarget, type RowMoves } from '@/components/drag-to-move';
import { MoreMenuTrigger } from '@/components/more-menu-trigger';
import { TagChip } from '@/components/tags/tag-chip';
import type { FieldOption } from '@/field-list';
import { documentCountLabel } from '@/named-items';

/** The table's grid: grip, option, ↑/↓, document count and the ⋯ menu. */
export const optionColumns =
  'grid items-center gap-x-3 grid-cols-[1.25rem_minmax(0,1fr)_auto_auto_2rem] md:grid-cols-[1.25rem_minmax(0,1fr)_auto_160px_2rem]';

/** How an option's row lets its viewer change it. */
export interface OptionRowManage extends RowMoves {
  /** Opens the editing row, to rename it or change its color. */
  onEdit: () => void;
  /** Removes it, asking first when documents have it. */
  onRemove: () => void;
  /** Why the last move or remove failed, if one did. */
  note: string | undefined;
}

/** A small ↑ or ↓ button of a row; off (its handler `undefined`) on the first or last row. */
function MoveButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={!onClick}
      onClick={onClick}
      className="grid size-7 place-items-center rounded-ctl text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-30"
    >
      {children}
    </button>
  );
}

/**
 * An option's ⋯ menu (glass, a frame element): Rename and Change color, both in the editing row,
 * and Remove.
 */
function OptionMenu({
  name,
  onEdit,
  onRemove,
}: {
  name: string;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <DropdownMenu>
      <MoreMenuTrigger name={name} />
      <DropdownMenuContent align="end" className="min-w-36">
        <DropdownMenuItem onClick={onEdit}>
          <Pencil aria-hidden />
          Rename
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onEdit}>
          <Palette aria-hidden />
          Change color
        </DropdownMenuItem>
        <DropdownMenuItem danger onClick={onRemove}>
          <Trash2 aria-hidden />
          Remove
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * One option in the table: its drag grip, its chip, ↑/↓ to move it one place, how many documents
 * have it chosen, and its ⋯ menu. Dragging the grip onto another row moves the option there.
 */
export function FieldOptionRow({
  option,
  fresh,
  manage,
}: {
  option: FieldOption;
  fresh: boolean;
  manage: OptionRowManage;
}) {
  const row = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={row}
      role="row"
      {...dropTarget(manage.onDrop)}
      className={cn(
        optionColumns,
        'border-b border-line px-4 py-2 hover:bg-hover sm:px-5',
        fresh && 'animate-fresh',
        manage.dragging && 'opacity-50',
      )}
    >
      <DragGrip id={option.id} name={option.name} row={row} moves={manage} />
      <span role="cell" data-option-name className="min-w-0">
        <TagChip name={option.name} color={option.color} />
      </span>
      <span role="cell" className="flex">
        <MoveButton label={`Move ${option.name} up`} onClick={manage.onMoveUp}>
          <ArrowUp aria-hidden className="size-4" />
        </MoveButton>
        <MoveButton label={`Move ${option.name} down`} onClick={manage.onMoveDown}>
          <ArrowDown aria-hidden className="size-4" />
        </MoveButton>
      </span>
      <span
        role="cell"
        className={cn(
          'text-right tabular-nums md:text-left',
          option.documentCount === 0 ? 'text-ink-3' : 'text-ink-2',
        )}
      >
        {documentCountLabel(option.documentCount)}
      </span>
      <span role="cell" className="flex justify-end">
        <OptionMenu name={option.name} onEdit={manage.onEdit} onRemove={manage.onRemove} />
      </span>
      {manage.note && (
        <p role="alert" className="col-span-full mt-1 pl-8 text-xs text-danger">
          {manage.note}
        </p>
      )}
    </div>
  );
}
