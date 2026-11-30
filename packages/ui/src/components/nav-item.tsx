import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { NavLink } from './nav-sub-list';

const itemClass = 'flex items-center gap-2.5 rounded-ctl px-2.5 py-1.5 text-sm';

/**
 * One sidebar entry. With `href` it is a link drawn with `link`, the app's own link (such as Next's),
 * so moving between places stays inside the app and what runs on the page (such as uploads) keeps
 * going; `current` marks the place the person is in. Without `href`, it is a place that arrives in a
 * later version: greyed, tagged "Soon", not clickable.
 */
export function NavItem(
  props: { icon: LucideIcon; children: ReactNode } & (
    { href?: undefined } | { href: string; link: NavLink; current?: boolean }
  ),
) {
  const { icon: Icon, children } = props;
  if (props.href === undefined) {
    return (
      <span
        aria-disabled="true"
        title="Arrives in a later version"
        className={`${itemClass} cursor-not-allowed text-ink-3`}
      >
        <Icon className="size-4" strokeWidth={1.75} />
        <span className="flex-1 truncate">{children}</span>
        <span className="text-[10px] tracking-wide uppercase">Soon</span>
      </span>
    );
  }
  const { href, link: Link, current = false } = props;
  return (
    <Link
      href={href}
      aria-current={current ? 'page' : undefined}
      className={`${itemClass} ${current ? 'bg-selected font-medium text-ink' : 'text-ink-2 hover:bg-hover hover:text-ink'}`}
    >
      <Icon className={`size-4 ${current ? 'text-accent' : ''}`} strokeWidth={1.75} />
      <span className="flex-1 truncate">{children}</span>
    </Link>
  );
}
