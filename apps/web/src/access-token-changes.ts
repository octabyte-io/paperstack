import { type AccessToken, accessTokenIn } from './access-tokens';
import type { ActionNote } from './action-note';
import { Problem, troubleText } from './form-problem';

// Renaming and revoking one of the person's own access tokens from its details panel: what each
// answer of the api means for the panel and the list.

/** Who revokes a token from their own Profile, named as their list will show them. */
export type Revoker = NonNullable<AccessToken['revokedBy']>;

/** Said when the token turned out to have ended or gone meanwhile. */
const goneNote: ActionNote = {
  tone: 'info',
  title: 'This token has ended',
  text: 'It expired or was revoked meanwhile. Reload the page to see it as it is now.',
};

/** What came of renaming a token: its new state, a problem with the name, or a note. */
export type RenameOutcome =
  | { kind: 'renamed'; token: AccessToken; note: ActionNote }
  | { kind: 'bad-name'; error: string }
  | { kind: 'failed'; note: ActionNote };

/**
 * Turns the answer to `PATCH /api/v1/access-tokens/:id` (its status and body; status 0 when the
 * api didn't answer) into what the panel shows: the renamed token, why the name was refused under
 * the name box, or a note saying why nothing changed.
 */
export function renameOutcome(status: number, body: unknown): RenameOutcome {
  const token = status === 200 ? accessTokenIn(body) : undefined;
  if (token) {
    return {
      kind: 'renamed',
      token,
      note: { tone: 'success', title: 'Renamed', text: `It's now called "${token.name}".` },
    };
  }
  const problem = Problem.safeParse(body).data;
  if (problem?.code === 'access_token_name_taken')
    return { kind: 'bad-name', error: problem.detail };
  if (problem?.code === 'validation_failed') {
    return { kind: 'bad-name', error: problem.errors?.[0]?.message ?? problem.detail };
  }
  if (problem?.code === 'access_token_not_found') return { kind: 'failed', note: goneNote };
  return {
    kind: 'failed',
    note: { tone: 'danger', title: 'Not renamed', text: troubleText(body) },
  };
}

/** What came of revoking a token: done, or a note saying why not. */
export type RevokeOutcome = { kind: 'revoked' } | { kind: 'failed'; note: ActionNote };

/**
 * Turns the answer to `DELETE /api/v1/access-tokens/:id` into what the panel does: the token is
 * revoked, or a note says why nothing changed.
 */
export function revokeOutcome(status: number, body: unknown): RevokeOutcome {
  if (status === 204) return { kind: 'revoked' };
  if (Problem.safeParse(body).data?.code === 'access_token_not_found') {
    return { kind: 'failed', note: goneNote };
  }
  return {
    kind: 'failed',
    note: { tone: 'danger', title: 'Not revoked', text: troubleText(body) },
  };
}

/** `token` as its list shows it once `by` revoked it at `at`; the api answers no body for it. */
export function revokedToken<Token extends AccessToken>(
  token: Token,
  by: Revoker,
  at: Date,
): Token {
  return { ...token, status: 'revoked', revokedAt: at.toISOString(), revokedBy: by };
}
