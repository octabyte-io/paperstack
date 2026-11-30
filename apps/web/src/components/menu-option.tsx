'use client';

import { cn } from '@paperstack/ui/lib/cn';
import type { ReactNode } from 'react';

/**
 * One choice in a typing box's drop-down list: hovering makes it the `active` one (`onActive`), a
 * click picks it (`onPick`) without taking the focus from the box. In a list picking several,
 * `checked` says whether it is picked.
 */
export function MenuOption({
  id,
  active,
  onActive,
  onPick,
  checked,
  children,
}: {
  id: string;
  active: boolean;
  checked?: boolean;
  onActive: () => void;
  onPick: () => void;
  children: ReactNode;
}) {
  return (
    <li
      id={id}
      role="option"
      aria-selected={active}
      aria-checked={checked}
      onMouseDown={(event) => {
        event.preventDefault(); // Keeps the box focused.
      }}
      onMouseEnter={onActive}
      onClick={onPick}
      className={cn(
        'flex cursor-pointer items-center gap-2.5 rounded-ctl px-2.5 py-1.5',
        active && 'bg-hover',
      )}
    >
      {children}
    </li>
  );
}

/**
 * Where ↑ or ↓ (`key`) moves the active choice from `active` in a list of `count`, going round from
 * the last to the first and back; none for any other key.
 */
export function arrowStep(key: string, active: number, count: number): number | undefined {
  const step = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[key];
  if (step === undefined) return undefined;
  const length = Math.max(count, 1);
  return (active + step + length) % length;
}
