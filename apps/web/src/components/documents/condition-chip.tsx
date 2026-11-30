import { cn } from '@paperstack/ui/lib/cn';
import { X } from 'lucide-react';
import type { ComponentProps } from 'react';

/** The × on a chip taking it out, named `label` for screen readers and `title` on hover. */
export function ChipRemove({
  label,
  title,
  onClick,
}: {
  label: string;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      onClick={onClick}
      className="ml-0.5 grid size-4.5 shrink-0 place-items-center rounded-full outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50"
    >
      <X aria-hidden className="size-3" />
    </button>
  );
}

/**
 * A field condition as a neutral grey chip in plain words: `children` ("Vendor is Acme"), the
 * whole `text` on hover, then `remove` (its ×). `className` sets its width.
 */
export function ConditionChip({
  text,
  remove,
  className,
  children,
  ...more
}: Omit<ComponentProps<'span'>, 'title'> & {
  text: string;
  remove: ComponentProps<typeof ChipRemove>;
}) {
  return (
    <span
      title={text}
      {...more}
      className={cn(
        'inline-flex h-5.5 min-w-0 items-center rounded-md border border-line bg-surface-2 pr-0.5 pl-2 text-xs font-medium text-ink-2',
        className,
      )}
    >
      <span className="truncate">{children}</span>
      <ChipRemove {...remove} />
    </span>
  );
}
