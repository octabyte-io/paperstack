import { cn } from '@paperstack/ui/lib/cn';
import type { ReactNode } from 'react';
import { type TagColor, tagChipClasses, tagDotClasses } from '@/tag-colors';

/**
 * A tag as a small soft-tint pill in its color, about 22px tall; a long name is cut off with "…"
 * at about 176px, with the full name on hover. `children` follow the name inside the pill, such as
 * a button taking the tag away.
 */
export function TagChip({
  name,
  color,
  className,
  children,
}: {
  name: string;
  color: TagColor;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <span
      title={name}
      className={cn(
        'inline-flex h-5.5 max-w-44 min-w-0 shrink-0 items-center rounded-full px-2 text-xs font-medium',
        tagChipClasses[color],
        className,
      )}
    >
      <span className="truncate">{name}</span>
      {children}
    </span>
  );
}

/** A tag's color as a small solid dot, for one-line tag lists. */
export function TagDot({ color, className }: { color: TagColor; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('size-2.5 shrink-0 rounded-full', tagDotClasses[color], className)}
    />
  );
}
