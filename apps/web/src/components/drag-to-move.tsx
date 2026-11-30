'use client';

import { GripVertical } from 'lucide-react';
import type { DragEvent, RefObject } from 'react';

/** How a row of a table kept in an order (fields, a field's options) moves to another place. */
export interface RowMoves {
  /** `undefined` on the first row. */
  onMoveUp: (() => void) | undefined;
  /** `undefined` on the last row. */
  onMoveDown: (() => void) | undefined;
  /** True while it is the row being dragged. */
  dragging: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  /** Set while another row is being dragged: dropping it on this row moves it here. */
  onDrop: (() => void) | undefined;
}

/** A row's handlers for taking a dragged row, spread on the row: none unless one is dragged. */
export function dropTarget(onDrop: (() => void) | undefined) {
  return {
    onDragOver:
      onDrop &&
      ((event: DragEvent) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      }),
    onDrop:
      onDrop &&
      ((event: DragEvent) => {
        event.preventDefault();
        onDrop();
      }),
  };
}

/** A row's drag grip, as its first cell: dragging it drags the whole row (`row`). */
export function DragGrip({
  id,
  name,
  row,
  moves,
}: {
  /** What the drag carries. */
  id: string;
  /** The row's name, for the grip's accessible name. */
  name: string;
  row: RefObject<HTMLDivElement | null>;
  moves: Pick<RowMoves, 'onDragStart' | 'onDragEnd'>;
}) {
  const startDrag = (event: DragEvent) => {
    event.dataTransfer.effectAllowed = 'move';
    // Firefox starts a drag only when it carries data.
    event.dataTransfer.setData('text/plain', id);
    if (row.current) event.dataTransfer.setDragImage(row.current, 12, 12);
    moves.onDragStart();
  };

  return (
    <span
      role="cell"
      draggable
      onDragStart={startDrag}
      onDragEnd={moves.onDragEnd}
      className="grid cursor-grab place-items-center text-ink-3 active:cursor-grabbing"
    >
      <GripVertical role="img" aria-label={`Drag to move ${name}`} className="size-4" />
    </span>
  );
}
