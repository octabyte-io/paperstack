import type { LucideIcon } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from 'cn';

/**
 * A large dashed box that invites the first step on an empty page (such as "Upload your first
 * document"): a round icon, a title and a line under it. It is a button; pass `onClick` to act.
 */
export function ActionBox({
  icon: Icon,
  title,
  children,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'title' | 'children'> & {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={cn(
        'grid w-full place-items-center rounded-panel border-2 border-dashed border-line px-6 py-16 text-center transition-colors hover:border-accent/50 hover:bg-hover focus-visible:border-accent focus-visible:outline-none',
        className,
      )}
      {...props}
    >
      <span className="grid size-12 place-items-center rounded-full bg-accent/10 text-accent">
        <Icon className="size-6" strokeWidth={1.75} />
      </span>
      <span className="mt-3 font-medium">{title}</span>
      <span className="mt-1 text-sm text-ink-2">{children}</span>
    </button>
  );
}
