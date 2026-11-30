# Deactivation lives on the membership, not the user

Deactivating someone marks their membership, not their user row: the membership gets a nullable `deactivated_at` timestamp (empty means active, filled means deactivated since then), and reactivating empties it again. The first design spoke of a "user status", and most self-hosted apps (Django, Gitea, Mattermost, Nextcloud) store it per user, but in PaperStack Cloud one person can belong to several organizations with one sign-in (see the ADR on users joining organizations through memberships), and one organization deactivating them must not lock them out of another. In Self-Hosted, with its single organization, the effect is the same as a user status: no active membership, no sign-in.

## Considered Options

- **A status on the user row**: matches the spec's wording and other apps, but in Cloud one organization could lock a person out of every organization.
- **A `status` text column (`active` / `deactivated`)**, alone or beside the timestamp: readable in SQL, but a second column can disagree with the first, and it would not say since when.
- **A `deactivated_by` column**: remembers only the last person, a half-made history; who did what waits for the audit log.

## Consequences

- One shared "active membership" condition is used by both sign-in and the per-request session check, so a deactivated person looks exactly like someone with no membership: sign-in is refused and open sessions stop working on the next request. Any later query for who may use an organization uses the same condition; the team list shows deactivated people, marked as such.
- The database refuses a deactivated Owner (`role <> 'owner' or deactivated_at is null`), so the Owner can never be locked out, even by a bug or a hand-written fix. "Nobody deactivates themselves" stays a code rule, since the table does not know who is acting.
- Existing memberships need no data change: the new column starts empty, so everyone is active.
