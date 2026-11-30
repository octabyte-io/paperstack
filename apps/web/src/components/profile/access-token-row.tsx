'use client';

import { ListRow } from '@paperstack/ui/components/list-row';
import { Pill } from '@paperstack/ui/components/pill';
import { useNow } from '@paperstack/ui/lib/use-now';
import { cn } from '@paperstack/ui/lib/cn';
import type { ReactNode } from 'react';
import {
  type AccessToken,
  endedReason,
  endingSoon,
  shownDay,
  shownHint,
  shownMoment,
} from '@/access-tokens';
import { formatMoment } from '@/time-format';

/**
 * The columns of the table from `md` up; phones show each token as a stacked card instead. The
 * Owner and Admins' table (`everyones`) adds when it was made and a last cell for links.
 */
const tokenColumns = (everyones: boolean) =>
  everyones
    ? 'md:grid md:grid-cols-[minmax(0,1.5fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_auto] md:items-start md:gap-x-3'
    : 'md:grid md:grid-cols-[minmax(0,1.6fr)_minmax(0,1.6fr)_minmax(0,1.3fr)_minmax(0,1.3fr)] md:items-start md:gap-x-3';

/** The table's head row, shown from `md` up; `everyones` as for {@link AccessTokenRow}. */
export function TokenTableHead({ everyones = false }: { everyones?: boolean }) {
  return (
    <div
      role="row"
      className={`hidden border-b border-line bg-surface-2 px-4 py-2 text-xs font-medium text-ink-3 sm:px-5 ${tokenColumns(everyones)}`}
    >
      <span role="columnheader">Name</span>
      <span role="columnheader">Scopes</span>
      {everyones && <span role="columnheader">Made</span>}
      <span role="columnheader">Last used</span>
      <span role="columnheader">Expires</span>
      {everyones && (
        <span role="columnheader" className="sr-only">
          Links
        </span>
      )}
    </div>
  );
}

/** When a script last used the token, and from which IP; "Never used" before its first use. */
function LastUsed({ token, now }: { token: AccessToken; now: Date | undefined }) {
  if (token.lastUsedAt === null) return <span className="text-ink-3">Never used</span>;
  const moment = now && formatMoment(token.lastUsedAt, now);
  return (
    <span className="flex flex-col">
      <time dateTime={token.lastUsedAt} title={moment?.full}>
        {moment?.label}
      </time>
      {token.lastUsedIp !== null && (
        <span className="truncate font-mono text-xs text-ink-3">{token.lastUsedIp}</span>
      )}
    </span>
  );
}

/** When the token ends, tagged "Ending soon" in its last 7 days; why it ended once it has. */
function Expires({ token, now }: { token: AccessToken; now: Date | undefined }) {
  if (!now) return <time dateTime={token.expiresAt} />;
  const ended = endedReason(token);
  if (ended !== undefined) return <span>{ended}</span>;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <time dateTime={token.expiresAt} title={shownMoment(token.expiresAt)}>
        {shownDay(token.expiresAt)}
      </time>
      {endingSoon(token, now) && <Pill tone="warning">Ending soon</Pill>}
    </span>
  );
}

/**
 * One access token: a table row from `md` up, a stacked card on phones. An ended token is greyed,
 * with why it ended in place of its expiry. Clicking it, or Enter on it, calls `onOpen`; the `open`
 * one (shown in the details panel) stays highlighted. In the Owner and Admins' table (`links`
 * given) the row also shows when it was made, and `links` last.
 */
export function AccessTokenRow<Token extends AccessToken>({
  token,
  open,
  onOpen,
  links,
}: {
  token: Token;
  open: boolean;
  onOpen: (token: Token) => void;
  links?: ReactNode;
}) {
  const now = useNow();
  const ended = token.status !== 'working';
  const everyones = links !== undefined;
  return (
    <ListRow
      data-token={token.id}
      data-ended={ended ? 'true' : undefined}
      open={open}
      onOpen={() => {
        onOpen(token);
      }}
      className={cn('space-y-1 text-sm', tokenColumns(everyones), { 'text-ink-3': ended })}
    >
      <div role="cell" className="min-w-0">
        <p className={cn('truncate font-medium', ended && 'line-through decoration-ink-3/60')}>
          {token.name}
        </p>
        <p className="font-mono text-xs text-ink-3">{shownHint(token)}</p>
      </div>
      <div role="cell" className="flex min-w-0 flex-wrap gap-1">
        {token.scopes.map((scope) => (
          <span
            key={scope}
            className="rounded-sm bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-ink-2"
          >
            {scope}
          </span>
        ))}
      </div>
      {everyones && (
        <div role="cell" className="text-xs md:text-sm">
          <span className="text-ink-3 md:hidden">Made </span>
          <time dateTime={token.createdAt} title={now && shownMoment(token.createdAt)}>
            {now && shownDay(token.createdAt)}
          </time>
        </div>
      )}
      <div role="cell" className="text-xs md:text-sm">
        <span className="text-ink-3 md:hidden">Last used </span>
        <LastUsed token={token} now={now} />
      </div>
      <div role="cell" className="text-xs md:text-sm">
        <span className="text-ink-3 md:hidden">Expires </span>
        <Expires token={token} now={now} />
      </div>
      {everyones && (
        <div role="cell" className="pt-1 text-xs md:pt-0 md:text-sm">
          {links}
        </div>
      )}
    </ListRow>
  );
}
