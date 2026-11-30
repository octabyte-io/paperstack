# Invites live apart from users until accepted

An invite is its own row (email, organization, role, who invited, link hash, expiry), and the user and membership are created together only when the person accepts. The `users` table already allows an empty password hash, so a passwordless user plus a membership could have stood in for an invite, but then sign-in, the team list, deactivation, password reset and every later feature would have to skip "users who haven't joined"; keeping invites apart means a user is always someone who can sign in, and cancelling an invite just deletes its row.

## Consequences

- Like sessions, only the SHA-256 hash of the link's random token is stored, so a link can never be shown again. "Copy invite link" and "Resend" both make a new link, which replaces the old one and restarts its 7 days: each invite has exactly one live link.
- Opening a link only shows the accept form; the link is used up when the form is sent, so mail scanners that open links can't spend it.
- A dead link (cancelled, expired, already used, replaced or made up) shows one page that does not say which.
