import { FileText, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * A calm note where a list has nothing to show, with nothing to click: `icon` (a document unless
 * given) in a grey circle, `title`, and what will show here or what to try.
 */
export function EmptyNote({
  icon: Icon = FileText,
  title,
  children,
}: {
  icon?: LucideIcon;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="grid place-items-center px-6 py-16 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-hover text-ink-2">
        <Icon className="size-6" strokeWidth={1.75} />
      </span>
      <p className="mt-3 font-medium">{title}</p>
      <div className="mt-1 text-sm text-ink-2">{children}</div>
    </div>
  );
}
