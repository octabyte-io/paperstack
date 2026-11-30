'use client';

import { Button } from '@paperstack/ui/components/button';
import { type ReactNode, useId } from 'react';
import { type SelectAllBox, selectedCount } from '@/document-selection';
import type { BulkActionLook } from '@/levels';

/**
 * One bulk action of the selection bar as the selected documents' levels allow it (`look`): the
 * action itself (`children`) when every one allows it; a disabled button showing `label`, with
 * the note saying how many don't ("You can't edit 2 of the selected documents"), when only some
 * do; nothing when none does.
 */
export function BulkActionGate({
  look,
  label,
  children,
}: {
  look: BulkActionLook;
  label: ReactNode;
  children: ReactNode;
}) {
  const noteId = useId();
  if (look.shows === 'hidden') return null;
  if (look.shows === 'enabled') return children;
  return (
    <span className="flex items-center gap-2">
      <Button size="sm" disabled focusableWhenDisabled aria-describedby={noteId}>
        {label}
      </Button>
      <span id={noteId} className="text-xs text-ink-2">
        {look.note}
      </span>
    </span>
  );
}

/**
 * The bar that takes the table header's place while documents are selected: sticky glass under
 * the top bar, with the select-all box ("Select all loaded": a dash while only some loaded rows are
 * selected), the count, the bulk `actions` (such as Tags ▾), an empty slot kept for the bulk Move
 * and Delete to come, the plugins' list actions (`pluginActions`), and Clear.
 */
export function SelectionBar({
  count,
  box,
  onToggleAll,
  onClear,
  actions,
  pluginActions,
}: {
  count: number;
  box: SelectAllBox;
  onToggleAll: () => void;
  onClear: () => void;
  actions: ReactNode;
  pluginActions?: ReactNode;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Selected documents"
      data-selection-bar
      className="sticky top-20 z-30 flex flex-wrap items-center gap-x-3 gap-y-2 border-b glass px-4 py-2 text-sm sm:px-5"
    >
      <input
        type="checkbox"
        aria-label="Select all loaded"
        title="Select all loaded"
        checked={box === 'ticked'}
        ref={(input) => {
          if (input) input.indeterminate = box === 'dash';
        }}
        onChange={onToggleAll}
        className="size-4 cursor-pointer accent-accent"
      />
      <span className="font-medium tabular-nums" aria-live="polite">
        {selectedCount(count)}
      </span>
      <div className="flex items-center gap-2">{actions}</div>
      {/* Kept empty for the bulk Move and Delete to come, between Tags ▾ and Clear. */}
      <div data-later-actions className="flex items-center gap-2" />
      {pluginActions}
      <Button variant="ghost" size="sm" className="ml-auto" onClick={onClear}>
        Clear
      </Button>
    </div>
  );
}
