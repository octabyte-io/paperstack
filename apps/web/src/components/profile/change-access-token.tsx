'use client';

import { Button } from '@paperstack/ui/components/button';
import { InlineConfirm } from '@paperstack/ui/components/inline-confirm';
import { TextField } from '@paperstack/ui/components/text-field';
import { Ban, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { renameOutcome, type Revoker, revokedToken, revokeOutcome } from '@/access-token-changes';
import type { AccessToken } from '@/access-tokens';
import type { ActionNote } from '@/action-note';
import { runApiAction, useApiAction } from '@/components/api-action';

/**
 * The token's name in a box, with Rename. A refused name shows under the box; once renamed the
 * token goes to `onRenamed`. Notes (renamed, or why not) go to `onNote`.
 */
export function RenameAccessToken({
  token,
  onRenamed,
  onNote,
}: {
  token: AccessToken;
  onRenamed: (token: AccessToken) => void;
  onNote: (note: ActionNote | undefined) => void;
}) {
  const [name, setName] = useState(token.name);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const rename = async () => {
    setBusy(true);
    onNote(undefined);
    const outcome = await runApiAction(
      (api) =>
        api.PATCH('/api/v1/access-tokens/{id}', {
          params: { path: { id: token.id } },
          body: { name },
        }),
      renameOutcome,
    );
    setBusy(false);
    if (outcome.kind === 'bad-name') {
      setError(outcome.error);
      return;
    }
    onNote(outcome.note);
    if (outcome.kind === 'renamed') {
      setName(outcome.token.name);
      onRenamed(outcome.token);
    }
  };
  return (
    <form
      noValidate
      className="flex items-start gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void rename();
      }}
    >
      <TextField
        name="name"
        label="Name"
        compact
        className="min-w-0 flex-1"
        autoComplete="off"
        value={name}
        error={error}
        onChange={(event) => {
          setName(event.target.value);
          setError(undefined);
        }}
      />
      <Button type="submit" className="mt-5" disabled={busy || name === token.name}>
        {busy && <LoaderCircle className="animate-spin" />}
        Rename
      </Button>
    </form>
  );
}

/**
 * Revoke…, with its red in-panel "are you sure". Once revoked, the token as `you` revoked it now
 * goes to `onRevoked`; a note saying why not goes to `onNote`. `anyones` revokes through the
 * Owner and Admins' endpoint, which takes anyone's token in the organization; otherwise through
 * the person's own. A `compact` one fits in a table row.
 */
export function RevokeAccessToken<Token extends AccessToken>({
  token,
  you,
  anyones = false,
  compact = false,
  onRevoked,
  onNote,
}: {
  token: Token;
  you: Revoker;
  anyones?: boolean;
  compact?: boolean;
  onRevoked: (token: Token) => void;
  onNote: (note: ActionNote | undefined) => void;
}) {
  const path = { params: { path: { id: token.id } } };
  const { busy, run } = useApiAction(
    (api) =>
      anyones
        ? api.DELETE('/api/v1/organization/access-tokens/{id}', path)
        : api.DELETE('/api/v1/access-tokens/{id}', path),
    revokeOutcome,
    (outcome) => {
      if (outcome.kind === 'revoked') {
        onNote(undefined);
        onRevoked(revokedToken(token, you, new Date()));
      } else onNote(outcome.note);
    },
  );
  return (
    <InlineConfirm
      label="Revoke…"
      icon={<Ban aria-hidden />}
      question={`Revoke "${token.name}"?`}
      confirmLabel="Revoke"
      backLabel="Keep token"
      busy={busy}
      danger
      compact={compact}
      onConfirm={run}
    >
      <p>Scripts using it are refused at once. This can't be undone.</p>
      {!compact && <p>Make a new token if you still need one.</p>}
    </InlineConfirm>
  );
}
