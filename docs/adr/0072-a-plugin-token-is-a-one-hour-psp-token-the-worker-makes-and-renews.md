# A plugin token is a one-hour `psp_` token the worker makes and renews

A plugin calls the public API with a plugin token that PaperStack makes on its own, never one a person makes. It has an access token's shape with its own start: `psp_` plus 43 random base62 characters and a 6-character checksum, so the API and secret scanners know its kind from the start alone, and only its SHA-256 hash is stored. Each token lasts one hour. The worker, which runs the plugin's process (see "Plugin code runs only in the worker, each plugin in a process of its own"), makes one for the plugin in that organization and hands it to the process, and makes a fresh one before it runs out. Plugin code never sees, stores or passes the token: the SDK's API client carries it. Turning the plugin off or removing it ends every token it holds in that organization at once and for good; turning it on again just means new ones are made. On every call the API reads the plugin's approved scopes fresh, never from a copy kept with the token.

A plugin token calls in like a script: the same `Authorization: Bearer` header and the same `401 invalid_token` for a bad, expired or ended token, and `403 insufficient_scope` past its scopes. Where a plugin may never call, it gets its own `403 not_for_plugins`: every internal endpoint, and endpoints about a person such as `GET /me`. Each plugin in each organization has its own flood-limit counts (general, uploads, search), with a user's numbers and apart from every person's. Plugin tokens are shown nowhere, not even as a hint; the admin's control is turning the plugin off, and the audit log names the plugin as the doer.

## Considered Options

- **One long-lived token made when the plugin is turned on**: it would have to be kept itself (locked) so it could be handed over again after every restart, and a leaked one keeps working until someone turns the plugin off. Other plugin platforms hand out tokens of about an hour for the same reason.
- **Reuse `403 not_for_access_tokens` for plugins**: it names a kind of token a plugin doesn't hold; renaming it would break scripts that check it.
- **Count a plugin's calls against the user who triggered the event**: a busy plugin would lock that person out of the web app, and work with no person behind it would have nowhere to count.

## Consequences

- The token check looks at the start: `pst_` goes to access tokens, `psp_` to plugin tokens, anything else is `401 invalid_token` without a lookup.
- Plugin tokens are never listed with access tokens and never appear in an audit entry; ended or expired ones are simply swept.
- Plugin authors read about `not_for_plugins` in the plugin docs; `not_for_access_tokens` stays exactly as it is.
