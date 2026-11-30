# Plugins ask for access-token scopes and hear only the events those scopes let them see

A plugin's manifest asks for the same 9 scopes an access token holds (`documents:read`, `documents:write`, `folders:write`, `tags:write`, `fields:write`, `access:write`, `trash:delete`, `team:read`, `audit:read`), in a field named `scopes`, not for a separate plugin list like the first design's (`documents:create`, `metadata:write`, `files:read`, `events:subscribe` and others). One list means one check in the API, one set of API docs, and one refusal: a plugin calling past its scopes gets the same `403 insufficient_scope`, naming the missing scope, as a script does. "Write includes read" holds as for tokens: any `*:write` scope and `trash:delete` also give `documents:read`. Actions in no scope (inviting people, changing a role, deactivating someone, organization settings, sending a test email, managing everyone's access tokens) stay closed to plugins, and so does installing, enabling or disabling plugins: no scope gives them, so a plugin can't even ask.

There is no `events:subscribe`. Listing an event in the manifest is the request to hear it, and each event needs the scope that lets the plugin see its thing: document, version, folder, tag, field, option and access-change events need `documents:read`; invite, membership and organization events need `team:read`. So a plugin with only `tags:write` may hear `document.created`. Installing is refused, naming the problem, when the manifest asks for a scope PaperStack doesn't know or lists an event its scopes don't cover, so a typo shows up at once rather than as a failure later. An admin approving "read documents" therefore knows exactly what the plugin will hear, the way other plugin platforms tie events to permissions.

## Considered Options

- **The spec's separate plugin list**: its words overlap the token scopes without matching them ("does `metadata:write` cover tags, fields or both?"), and it would need its own mapping to actions, docs and refusals.
- **An `events:subscribe` scope**: tells the admin only that the plugin hears "events", not which ones or what they reveal.
- **Ignore unknown scopes at install**: the plugin installs, then fails later on a call it never got, with no clue why.

## Consequences

- Adding a scope or an event later must say which scope sees that event; the list of event families and their scopes is part of the plugin contract.
- The manifest field is `scopes`, the word the API docs already use, though the first design called them "permissions".
