# A plugin's changes name the person who installed it where a row must name a user

Some of PaperStack's own rows must name a user: who made a document, tag, folder or field, who last changed a document, who moved it to the trash. A plugin is no user, but its plugin token may make and change those things. Where such a row needs a user, a plugin's change names the person who installed the plugin in that organization; the audit log stays the record of who really did it, and names the plugin as the doer (see "A plugin is a doer of its own"). Everywhere else a plugin's call has no person behind it: it has no membership of anyone (so no folder, document or role a person holds reaches it), no folder or default level, `me` names nobody for it (the audit log's `doer=me` and search's `by:me` match nothing, never the installer's work), and only its approved scopes limit it.

## Considered Options

- **Let those columns be empty or name a plugin**: every "made by" and "changed by" in the API, the web app and the event data would gain a second kind, a breaking change to answers scripts already read, only so that plugins can call in.
- **The person who approved its scopes**: closer to "who let it", but there is none for a plugin that asks for no scopes, and it changes whenever someone approves more.

## Consequences

- A document's "changed by" can show the installer for a change the plugin made; the audit log shows the plugin.
- Telling plugin work apart in those rows can be added later, beside the user, without undoing this.
