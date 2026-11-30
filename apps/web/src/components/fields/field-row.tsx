'use client';

import { cn } from '@paperstack/ui/lib/cn';
import Link from 'next/link';
import { DragGrip, dropTarget, type RowMoves } from '@/components/drag-to-move';
import { useRef } from 'react';
import { type Field, fieldKindLabel, hasOptions } from '@/field-list';
import { fieldOptionsAddress } from '@/field-options';
import { documentCountLabel } from '@/named-items';
import { FieldMenu } from './field-menu';
import { FieldNameEditor } from './field-name-editor';
import { FieldTypeBadge } from './field-type-badge';

/** The table's grid: grip, name, type and document count (from `md`), and the ⋯ menu. */
export const fieldColumns =
  'grid items-center gap-x-3 grid-cols-[1.25rem_minmax(0,1fr)_2rem] md:grid-cols-[1.25rem_minmax(0,1fr)_110px_150px_2rem]';

/** How a field's row lets its viewer rename, move and delete it. */
export interface FieldRowManage extends RowMoves {
  /** True while its name is open to rename in the row. */
  renaming: boolean;
  onStartRename: () => void;
  onRenamed: (field: Field) => void;
  onStopRename: () => void;
  /** Asks before deleting it. */
  onDelete: () => void;
  /** On a user field only: lets it hold more than one user (true) or only one, saving at once. */
  onAllowMultiple: ((allowMultiple: boolean) => void) | undefined;
  /** Why the last move or delete failed, if one did. */
  note: string | undefined;
}

/**
 * One field in the table: its drag grip, name, type and how many documents have a value for it,
 * with the type and count under the name on a phone, and its ⋯ menu. Clicking the name opens it to
 * rename in the row; dragging the grip onto another row moves the field there. A select or
 * multi-select field's row links to its options page, saying how many options it has.
 */
export function FieldRow({
  field,
  fresh,
  manage,
}: {
  field: Field;
  fresh: boolean;
  manage: FieldRowManage;
}) {
  const row = useRef<HTMLDivElement>(null);
  const count = documentCountLabel(field.documentCount);

  return (
    <div
      ref={row}
      role="row"
      data-field={field.id}
      {...dropTarget(manage.onDrop)}
      className={cn(
        fieldColumns,
        'border-b border-line px-4 py-2.5 last:border-b-0 hover:bg-hover sm:px-5',
        fresh && 'animate-fresh',
        manage.dragging && 'opacity-50',
      )}
    >
      <DragGrip id={field.id} name={field.name} row={row} moves={manage} />
      <span role="cell" className="min-w-0">
        {manage.renaming ? (
          <FieldNameEditor field={field} onSaved={manage.onRenamed} onClose={manage.onStopRename} />
        ) : (
          <span className="flex min-w-0 items-baseline gap-2">
            <button
              type="button"
              aria-label={`Rename ${field.name}`}
              title={field.name}
              onClick={manage.onStartRename}
              className="block min-w-0 truncate rounded-ctl text-left font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <span data-field-name>{field.name}</span>
            </button>
            {hasOptions(field) && (
              <Link
                href={fieldOptionsAddress(field.id)}
                className="shrink-0 rounded-ctl text-xs whitespace-nowrap text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent/50"
              >
                Options ({field.options.length})
              </Link>
            )}
          </span>
        )}
        <span className="mt-0.5 block text-xs text-ink-3 md:hidden">
          {fieldKindLabel(field)} · {count}
        </span>
      </span>
      <span role="cell" className="hidden md:block">
        <FieldTypeBadge field={field} />
      </span>
      <span
        role="cell"
        className={cn(
          'hidden tabular-nums md:block',
          field.documentCount === 0 ? 'text-ink-3' : 'text-ink-2',
        )}
      >
        {count}
      </span>
      <span role="cell" className="flex justify-end">
        <FieldMenu
          name={field.name}
          optionsHref={hasOptions(field) ? fieldOptionsAddress(field.id) : undefined}
          onRename={manage.onStartRename}
          onMoveUp={manage.onMoveUp}
          onMoveDown={manage.onMoveDown}
          onDelete={manage.onDelete}
          allowMultiple={field.type === 'user' ? field.allowMultiple : undefined}
          onAllowMultiple={manage.onAllowMultiple}
        />
      </span>
      {manage.note && (
        <p role="alert" className="col-span-full mt-1 pl-8 text-xs text-danger">
          {manage.note}
        </p>
      )}
    </div>
  );
}
