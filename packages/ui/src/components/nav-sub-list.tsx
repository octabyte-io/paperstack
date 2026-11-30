import type { ComponentType, ReactNode } from 'react';

/** One section of a sidebar place with sections (such as Settings › Email). */
export interface NavSection {
  label: string;
  href: string;
  current: boolean;
}

/** What a section's link is drawn with: the app's own link (such as Next's), for in-app moves. */
export type NavLink = ComponentType<{
  href: string;
  className: string;
  'aria-current'?: 'page';
  children: ReactNode;
}>;

/**
 * The sections of a sidebar place, listed under its entry while the person is in it. Each section
 * is drawn with `link`, so moving between sections stays inside the app.
 */
export function NavSubList({
  label,
  sections,
  link: Link,
}: {
  label: string;
  sections: NavSection[];
  link: NavLink;
}) {
  return (
    <ul aria-label={label} className="mt-0.5 ml-5 space-y-0.5 border-l border-line pl-2">
      {sections.map(({ label: section, href, current }) => (
        <li key={href}>
          <Link
            href={href}
            aria-current={current ? 'page' : undefined}
            className={`block truncate rounded-ctl px-2.5 py-1.5 text-sm ${current ? 'bg-selected font-medium text-ink' : 'text-ink-2 hover:bg-hover hover:text-ink'}`}
          >
            {section}
          </Link>
        </li>
      ))}
    </ul>
  );
}
