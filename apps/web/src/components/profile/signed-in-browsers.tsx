'use client';

import { Button } from '@paperstack/ui/components/button';
import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { Pill } from '@paperstack/ui/components/pill';
import { Toast } from '@paperstack/ui/components/toast';
import { useNow } from '@paperstack/ui/lib/use-now';
import { ArrowDown, LoaderCircle, LogOut } from 'lucide-react';
import { useBrowserPages } from '@/components/profile/use-browser-pages';
import { useSignOutBrowsers } from '@/components/profile/use-sign-out-browsers';
import { browserLabel } from '@/browser-label';
import { formatMoment } from '@/time-format';
import { lastActiveWording } from '@/last-active';
import type { SignedInBrowser, SignedInBrowserPage } from '@/profile-page-data';
import { othersLine, signOutConfirm } from '@/sign-out-browsers';

/** The columns of the table from `md` up; phones show each browser as a stacked card instead. */
const columns =
  'md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_minmax(0,1.2fr)_6.5rem] md:items-center md:gap-x-3';

function TableHead() {
  return (
    <div
      role="row"
      className={`hidden bg-surface-2 px-3 py-2 text-xs font-medium text-ink-3 ${columns}`}
    >
      <span role="columnheader">Browser</span>
      <span role="columnheader">IP address</span>
      <span role="columnheader">First signed in</span>
      <span role="columnheader">Last active</span>
      <span role="columnheader">Sign out</span>
    </div>
  );
}

/** When the user first signed in on a browser, in the viewer's clock, with the full date on hover. */
function SignedInAt({ at }: { at: string }) {
  const now = useNow();
  const moment = now && formatMoment(at, now);
  return (
    <time dateTime={at} title={moment?.full}>
      {moment?.label}
    </time>
  );
}

/** When a browser was last active, in words ("Active now" for this browser). */
function LastActive({ browser }: { browser: SignedInBrowser }) {
  const now = useNow();
  return (
    <time dateTime={browser.lastActiveAt} className={browser.current ? 'text-success' : undefined}>
      {lastActiveWording(browser, now)}
    </time>
  );
}

/**
 * One browser the user is signed in on: a table row from `md` up, a stacked card on phones.
 * Every browser but this one has a Sign out button, which calls `onSignOut`.
 */
function BrowserRow({
  browser,
  onSignOut,
}: {
  browser: SignedInBrowser;
  onSignOut: (browser: SignedInBrowser) => void;
}) {
  const ip = browser.ip ?? 'Unknown';
  return (
    <div
      role="row"
      data-session={browser.id}
      className={`space-y-0.5 border-t border-line px-3 py-3 text-sm ${columns}`}
    >
      <div role="cell" className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5 font-medium">
          <span className="truncate">{browserLabel(browser)}</span>
          {browser.current && <Pill tone="accent">This browser</Pill>}
        </div>
        {browser.current && (
          <p className="mt-0.5 text-xs text-ink-3">
            To sign out here, use Sign out in your avatar menu.
          </p>
        )}
      </div>
      <div role="cell" className="truncate font-mono text-xs text-ink-2" title={ip}>
        <span className="font-sans text-ink-3 md:hidden">IP address </span>
        {ip}
      </div>
      <div role="cell" className="text-xs text-ink-2 md:text-sm">
        <span className="text-ink-3 md:hidden">First signed in </span>
        <SignedInAt at={browser.signedInAt} />
      </div>
      <div role="cell" className="text-xs text-ink-2 md:text-sm">
        <span className="text-ink-3 md:hidden">Last active </span>
        <LastActive browser={browser} />
      </div>
      <div role="cell" className={browser.current ? 'hidden md:block' : 'pt-2 md:pt-0'}>
        {!browser.current && (
          <Button
            size="sm"
            aria-label={`Sign out ${browserLabel(browser)}`}
            onClick={() => {
              onSignOut(browser);
            }}
          >
            Sign out
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * The Profile's Where you're signed in list, this browser first, with "Show more" while there are
 * more. Other browsers are signed out one by one or all at once, after a confirm pop-up.
 */
export function SignedInBrowsers({ firstPage }: { firstPage: SignedInBrowserPage }) {
  const { list, loading, moreFailed, showMore, setList, reload } = useBrowserPages(firstPage);
  const signOut = useSignOutBrowsers({ list, setList, reload });
  const confirmText = signOut.asking && signOutConfirm(signOut.asking);
  return (
    <div className="space-y-3">
      <div
        role="table"
        aria-label="Browsers you're signed in on"
        className="overflow-hidden rounded-ctl border border-line bg-surface [&>[role=row]:nth-child(2)]:border-t-0 md:[&>[role=row]:nth-child(2)]:border-t"
      >
        <TableHead />
        {list.items.map((browser) => (
          <BrowserRow
            key={browser.id}
            browser={browser}
            onSignOut={(one) => {
              signOut.ask({ kind: 'one', browser: one });
            }}
          />
        ))}
      </div>
      {list.nextCursor !== null && (
        <div className="flex flex-col items-center gap-2">
          {moreFailed !== false && (
            <p role="alert" className="text-sm text-danger">
              {typeof moreFailed === 'string'
                ? moreFailed
                : 'More browsers could not be loaded. Try again.'}
            </p>
          )}
          <Button disabled={loading} focusableWhenDisabled onClick={showMore}>
            {loading ? <LoaderCircle className="animate-spin" /> : <ArrowDown />}
            Show more
          </Button>
        </div>
      )}
      {othersLine(list) === 'sign-out-all' ? (
        <Button
          onClick={() => {
            signOut.ask({ kind: 'others' });
          }}
        >
          <LogOut />
          Sign out all other browsers
        </Button>
      ) : (
        <p className="text-sm text-ink-3">You're not signed in on any other browser.</p>
      )}
      <ConfirmDialog
        open={signOut.open}
        question={confirmText?.question ?? ''}
        confirmLabel="Sign out"
        busy={signOut.busy}
        onConfirm={signOut.confirm}
        onCancel={signOut.cancel}
      >
        {confirmText?.description}
      </ConfirmDialog>
      {signOut.toast && (
        <Toast key={signOut.toast.key} tone={signOut.toast.tone} onClose={signOut.closeToast}>
          {signOut.toast.text}
        </Toast>
      )}
    </div>
  );
}
