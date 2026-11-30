'use client';

import { ChevronRight, type LucideIcon } from 'lucide-react';
import { Children, type ReactNode, useId, useState } from 'react';
import type { NavLink } from './nav-sub-list';

/**
 * One branch of a sidebar tree, as an `<li>` (put the top branches in a `<ul>`): a chevron that
 * opens and closes it when it has `children` (the branches under it), then its link, drawn with
 * `link` so moving stays inside the app. A long `label` is cut short with "…" and shown in full on
 * hover. `current` highlights the place the person is in; `defaultOpen` starts the branch open,
 * or `open` with `onOpenChange` keeps it open or closed from outside. `mark` (such as a small icon
 * naming the branch's state) sits right after the label, inside the link. `menu` (such as a ⋯ menu's
 * button) sits at the end of the row, shown on hover, on focus, while its menu is open and always
 * on touch screens. `id` names the branch (it is on the chevron as `data-branch`).
 */
export function TreeBranch({
  id,
  label,
  href,
  icon: Icon,
  link: Link,
  current = false,
  defaultOpen = false,
  open: openFromOutside,
  onOpenChange,
  mark,
  menu,
  children,
}: {
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
  link: NavLink;
  current?: boolean;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  mark?: ReactNode;
  menu?: ReactNode;
  children?: ReactNode;
}) {
  const [openHere, setOpenHere] = useState(defaultOpen);
  const open = openFromOutside ?? openHere;
  const setOpen = (next: boolean) => {
    setOpenHere(next);
    onOpenChange?.(next);
  };
  const group = useId();
  const hasBranches = Children.count(children) > 0;
  return (
    <li>
      <div
        className={`group/branch flex items-center gap-0.5 rounded-ctl ${current ? 'bg-selected' : 'hover:bg-hover'}`}
      >
        {hasBranches ? (
          <button
            type="button"
            aria-expanded={open}
            data-branch={id}
            aria-controls={open ? group : undefined}
            aria-label={`${open ? 'Close' : 'Open'} ${label}`}
            onClick={() => {
              setOpen(!open);
            }}
            className="grid size-6 shrink-0 place-items-center rounded-ctl text-ink-3 outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <ChevronRight
              className={`size-3.5 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}
              strokeWidth={2}
            />
          </button>
        ) : (
          <span aria-hidden className="size-6 shrink-0" />
        )}
        <Link
          href={href}
          aria-current={current ? 'page' : undefined}
          className={`flex min-w-0 flex-1 items-center gap-2 rounded-ctl py-1.5 pr-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${current ? 'font-medium text-ink' : 'text-ink-2 hover:text-ink'}`}
        >
          <Icon
            aria-hidden
            className={`size-4 shrink-0 ${current ? 'text-accent' : ''}`}
            strokeWidth={1.75}
          />
          <span title={label} className="min-w-0 flex-1 truncate">
            {label}
          </span>
          {mark}
        </Link>
        {menu !== undefined && (
          <div className="flex shrink-0 opacity-0 group-hover/branch:opacity-100 focus-within:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
            {menu}
          </div>
        )}
      </div>
      {hasBranches && open && (
        <ul id={group} className="ml-3 space-y-0.5 border-l border-line pl-1">
          {children}
        </ul>
      )}
    </li>
  );
}
