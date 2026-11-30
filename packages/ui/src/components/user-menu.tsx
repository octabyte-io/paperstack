'use client';

import { Popover } from '@base-ui/react/popover';
import { Avatar } from '@paperstack/ui/components/avatar';
import { MenuLink } from '@paperstack/ui/components/menu-link';
import { ThemeSwitch } from '@paperstack/ui/components/theme-switch';
import { BookOpen, BookText, Info, KeyRound, LogOut, UserRound } from 'lucide-react';
import type { ReactNode } from 'react';

/** A small amber dot that asks for the user's attention (it is not read out). */
function AttentionDot({ className }: { className: string }) {
  return (
    <span
      aria-hidden
      data-attention-dot
      className={`size-2.5 shrink-0 rounded-full bg-warning ${className}`}
    />
  );
}

/**
 * The signed-in user's avatar in the top bar. It opens a glass menu with who they are, a link to
 * their Profile, Change password, the User guide and the API docs (each in a new tab), About PaperStack, the theme switch
 * and Sign out; Escape or a click outside closes it. While something on their own Profile needs them (`attention`, such as "Verify your email
 * address"), the avatar and the Profile item carry an amber dot, the avatar's label says why, and
 * `notice` shows at the top of the menu.
 */
export function UserMenu({
  name,
  email,
  detail,
  profileHref,
  userGuideHref,
  apiDocsHref,
  onSignOut,
  onChangePassword,
  onAbout,
  attention,
  notice,
}: {
  name: string;
  email: string;
  /** A line under the email, such as the role and organization. */
  detail: string;
  /** The address of the user's own Profile page. */
  profileHref: string;
  /** The address of the User guide's start page, opened in a new tab. */
  userGuideHref: string;
  /** The address of the API docs, opened in a new tab. */
  apiDocsHref: string;
  onSignOut: () => void;
  /** Opens the change-password form; the menu closes first. */
  onChangePassword: () => void;
  /** Opens the About PaperStack panel; the menu closes first. */
  onAbout: () => void;
  /** What needs the user's attention, in a few words; leave out when nothing does. */
  attention?: string;
  /** A box at the top of the menu about what needs attention. */
  notice?: ReactNode;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={`User menu for ${name}${attention === undefined ? '' : `: ${attention}`}`}
        className="relative rounded-full outline-none hover:ring-2 hover:ring-accent/40 focus-visible:ring-2 focus-visible:ring-accent/50 data-popup-open:ring-2 data-popup-open:ring-accent/40"
      >
        <Avatar name={name} />
        {attention !== undefined && (
          <AttentionDot className="absolute -top-0.5 -right-0.5 ring-2 ring-canvas" />
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="isolate z-50" align="end" sideOffset={8}>
          <Popover.Popup
            className={`${notice === undefined ? 'w-64' : 'w-72'} origin-(--transform-origin) rounded-pop glass-strong p-1 text-ink shadow-xl outline-none`}
          >
            {notice}
            <div className="flex items-center gap-3 px-2.5 py-2">
              <Avatar name={name} size="lg" />
              <div className="min-w-0">
                <Popover.Title className="truncate text-sm font-medium">{name}</Popover.Title>
                <div className="truncate text-xs text-ink-3">{email}</div>
                <div className="truncate text-xs text-ink-3">{detail}</div>
              </div>
            </div>
            <div className="my-1 border-t border-line" />
            <MenuLink
              href={profileHref}
              icon={<UserRound className="size-4 text-ink-2" strokeWidth={1.75} />}
              end={attention !== undefined && <AttentionDot className="mr-0.5" />}
            >
              Profile
            </MenuLink>
            <Popover.Close
              onClick={onChangePassword}
              className="flex w-full items-center gap-2.5 rounded-ctl px-2.5 py-2 text-sm outline-none hover:bg-hover focus-visible:bg-hover"
            >
              <KeyRound className="size-4 text-ink-2" strokeWidth={1.75} />
              Change password
            </Popover.Close>
            <MenuLink
              href={userGuideHref}
              newTab
              icon={<BookText className="size-4 text-ink-2" strokeWidth={1.75} />}
            >
              User guide
            </MenuLink>
            <MenuLink
              href={apiDocsHref}
              newTab
              icon={<BookOpen className="size-4 text-ink-2" strokeWidth={1.75} />}
            >
              API docs
            </MenuLink>
            <Popover.Close
              onClick={onAbout}
              className="flex w-full items-center gap-2.5 rounded-ctl px-2.5 py-2 text-sm outline-none hover:bg-hover focus-visible:bg-hover"
            >
              <Info className="size-4 text-ink-2" strokeWidth={1.75} />
              About PaperStack
            </Popover.Close>
            <div className="my-1 border-t border-line" />
            <div className="flex items-center justify-between px-2.5 py-1.5 text-sm">
              <span className="text-ink-2">Theme</span>
              <ThemeSwitch flat />
            </div>
            <div className="my-1 border-t border-line" />
            <button
              type="button"
              onClick={onSignOut}
              className="flex w-full items-center gap-2.5 rounded-ctl px-2.5 py-2 text-sm outline-none hover:bg-hover focus-visible:bg-hover"
            >
              <LogOut className="size-4 text-ink-2" strokeWidth={1.75} />
              Sign out
            </button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
