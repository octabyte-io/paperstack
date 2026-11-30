import { ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * One link row of a menu or a panel's list: an icon, the text, and at the end `end` (such as a dot or
 * a chevron). With `newTab` it opens in a new tab, says so to screen readers and ends with the
 * new-tab mark instead.
 */
export function MenuLink({
  href,
  icon,
  newTab = false,
  end,
  children,
}: {
  href: string;
  icon: ReactNode;
  newTab?: boolean;
  end?: ReactNode;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      {...(newTab && { target: '_blank', rel: 'noopener noreferrer' })}
      className="flex w-full items-center gap-2.5 rounded-ctl px-2.5 py-2 text-sm outline-none hover:bg-hover focus-visible:bg-hover"
    >
      {icon}
      <span className="flex-1">
        {children}
        {newTab && <span className="sr-only"> (opens in a new tab)</span>}
      </span>
      {newTab ? (
        <ExternalLink aria-hidden className="size-3.5 text-ink-3" strokeWidth={1.75} />
      ) : (
        end
      )}
    </a>
  );
}
