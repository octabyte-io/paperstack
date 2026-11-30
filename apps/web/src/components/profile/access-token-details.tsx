'use client';

import { Fact, Facts } from '@paperstack/ui/components/facts';
import { Pill } from '@paperstack/ui/components/pill';
import { useNow } from '@paperstack/ui/lib/use-now';
import { type ReactNode, useState } from 'react';
import { type Revoker } from '@/access-token-changes';
import {
  type AccessToken,
  endedReason,
  endingSoon,
  scopeWords,
  shownHint,
  shownMoment,
} from '@/access-tokens';
import type { ActionNote } from '@/action-note';
import { RenameAccessToken, RevokeAccessToken } from '@/components/profile/change-access-token';
import { ActionNoteAlert } from '@/components/team/team-action';
import { formatMoment } from '@/time-format';

/**
 * When and how the token was made, when it ends, and its last use; `before` puts more facts first
 * (such as whose it is).
 */
function TokenFacts({
  token,
  now,
  before,
}: {
  token: AccessToken;
  now: Date | undefined;
  before?: ReactNode;
}) {
  const lastUsed = token.lastUsedAt !== null && now ? formatMoment(token.lastUsedAt, now) : null;
  return (
    <Facts>
      {before}
      <Fact name="Hint">
        <span className="font-mono">{shownHint(token)}</span>
      </Fact>
      <Fact name="Made">{now && shownMoment(token.createdAt)}</Fact>
      <Fact name="Expires">
        <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
          {now && shownMoment(token.expiresAt)}
          {now && endingSoon(token, now) && <Pill tone="warning">Ending soon</Pill>}
        </span>
      </Fact>
      <Fact name="Last used">
        {token.lastUsedAt === null ? (
          <span className="text-ink-3">Never used</span>
        ) : (
          <time dateTime={token.lastUsedAt} title={lastUsed?.full}>
            {lastUsed?.label}
          </time>
        )}
      </Fact>
      {token.lastUsedIp !== null && (
        <Fact name="IP">
          <span className="font-mono">{token.lastUsedIp}</span>
        </Fact>
      )}
      {token.lastUsedProgram !== null && <Fact name="Program">{token.lastUsedProgram}</Fact>}
    </Facts>
  );
}

/**
 * What the details panel shows of any token: its name and hint (and why it ended, once it has),
 * its facts (`facts` first, such as whose it is) and its scopes in plain words.
 */
export function AccessTokenSummary({ token, facts }: { token: AccessToken; facts?: ReactNode }) {
  const now = useNow();
  const ended = now && endedReason(token);
  return (
    <>
      <div className="pt-3 pb-4">
        <h2 className="text-base leading-snug font-semibold break-words">{token.name}</h2>
        <div className="font-mono text-xs text-ink-3">{shownHint(token)}</div>
        {ended !== undefined && <p className="mt-1 text-sm text-ink-2">{ended}</p>}
      </div>
      <TokenFacts token={token} now={now} before={facts} />
      <section aria-label="Scopes" className="mt-4">
        <h3 className="text-xs font-medium tracking-wide text-ink-3 uppercase">What it may do</h3>
        <ul className="mt-2 space-y-1.5 rounded-panel border border-line bg-surface px-3 py-2 text-sm">
          {token.scopes.map((scope) => (
            <li key={scope}>
              <div>{scopeWords(scope)}</div>
              <div className="font-mono text-xs text-ink-3">{scope}</div>
            </li>
          ))}
        </ul>
        <p className="mt-1.5 text-label text-ink-3">
          Scopes and expiry can't change. Make a new token to change them.
        </p>
      </section>
    </>
  );
}

/** Said in place of the actions of a token that has ended: it can't be `what` any more. */
export function EndedTokenNote({ what }: { what: string }) {
  return (
    <p className="text-label text-ink-3">
      An ended token can't be {what}. It leaves this list 30 days after it ended.
    </p>
  );
}

/**
 * One of the person's own access tokens in the Profile's details panel: its name, facts and scopes
 * in plain words. A working token can be renamed, or revoked after an in-place confirm; either
 * change goes to `onChanged` (`you` names who revoked it). An ended token says why it ended and
 * offers neither.
 */
export function AccessTokenDetails({
  token,
  you,
  onChanged,
}: {
  token: AccessToken;
  you: Revoker;
  onChanged: (token: AccessToken) => void;
}) {
  const [note, setNote] = useState<ActionNote>();
  return (
    <>
      <AccessTokenSummary token={token} />
      <div className="mt-4 space-y-3">
        {token.status === 'working' ? (
          <>
            <RenameAccessToken token={token} onRenamed={onChanged} onNote={setNote} />
            <RevokeAccessToken token={token} you={you} onRevoked={onChanged} onNote={setNote} />
          </>
        ) : (
          <EndedTokenNote what="renamed or revoked" />
        )}
        <ActionNoteAlert note={note} />
      </div>
    </>
  );
}
