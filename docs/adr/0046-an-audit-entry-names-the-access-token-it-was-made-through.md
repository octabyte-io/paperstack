# An audit entry names the access token it was made through

Work done through an access token keeps the token's user as its doer; there is no token doer kind, since a token can only ever do what its user may do. The entry also keeps which token it was made through, in three columns that are empty for browser work: the token's id, its name as it was then, and its visible part (`pst_…a1b2`). The web shows it beside the doer ("Sara Khan · via token 'Backup script' (pst_…a1b2)") and in the details panel. `GET /api/v1/audit-entries?accessToken=<id>` lists everything done through one token, backed by its own index; the web reaches it from a jump button in the details panel and a "See its activity" link on each token in Settings → Access tokens, not from a new filter-bar menu. Using a token writes no "signed in" entry, and a call with a wrong, revoked or expired token writes no entry at all: a broken script would flood the log, and the flood limit already covers repeated bad calls.

A token is its own subject kind, `access_token`, so the subject filter shows its whole story after the daily sweep has deleted it. Four activities cover it: `access_token.created`, `access_token.renamed` (old and new name), `access_token.revoked` and `access_token.all_revoked`. Details hold the visible part, scopes, expiry and whose token it is; never the secret or its hash. The doer is whoever revoked it, so an Admin revoking someone's token is the doer and the details name the token's user. When several tokens end at once, each gets its own `access_token.revoked` entry started by the action that ended them: `access_token.all_revoked` (the person is its subject), `membership.deactivated` or `user.password_reset`; with no working tokens these stay single entries. Expiry writes no entry: nothing happens at that moment, and the created entry already holds the expiry date. Token entries send no events in v0.8.

## Considered Options

- **The token in `details` only**: no schema change, but "what did this leaked token do?" would scan every entry's details instead of using an index.
- **A token as its own doer kind**: reads as if a script acts on its own, though it only ever acts as its user, and the Person filter would miss its work.
- **One entry for a revoke-all, the tokens listed in its details**: shorter, but filtering by one token would no longer find its revoke.
- **A System entry when a token expires, written by the daily sweep**: up to a day late, for a moment that was known when the token was made.
- **An entry for each refused token call**: one forgotten cron job would write thousands of lines a day.

## Consequences

- The `accessToken` filter and the `access_token` subject kind are part of the public REST API.
- Each audit list item gains `accessToken { id, name, hint }`, empty for browser work.
