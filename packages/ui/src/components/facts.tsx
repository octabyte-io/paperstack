import type { ReactNode } from 'react';

/**
 * A card of name–value lines in a details panel ("Size: 1.2 MB"), each a {@link Fact}; `after`
 * sits in the card under them, such as a block of further lines with its own heading.
 */
export function Facts({
  className = '',
  children,
  after,
}: {
  className?: string;
  children: ReactNode;
  after?: ReactNode;
}) {
  return (
    <div className={`rounded-panel border border-line bg-surface px-3 py-1 text-sm ${className}`}>
      <dl>{children}</dl>
      {after}
    </div>
  );
}

/**
 * One line of {@link Facts}: the name on the left (after `mark`, such as a small icon saying where
 * the line comes from), the value on the right.
 */
export function Fact({
  name,
  mark,
  children,
}: {
  name: string;
  mark?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5">
      <dt className={mark ? 'flex items-center gap-1.5 text-ink-3' : 'text-ink-3'}>
        {mark}
        {name}
      </dt>
      <dd className="min-w-0 text-right break-words">{children}</dd>
    </div>
  );
}
