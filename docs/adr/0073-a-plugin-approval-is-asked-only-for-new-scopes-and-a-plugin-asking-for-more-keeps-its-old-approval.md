# A plugin approval is asked only for new scopes, and a plugin asking for more keeps its old approval

Turning a plugin on in an organization is where its scopes are approved: the Owner or an Admin sees one pop-up listing the scopes (and, for information, the events the plugin will hear) and either approves them all and turns it on, or cancels, which leaves it installed and off with nothing saved or logged. The approval is all or nothing; nobody can untick a single scope. Only scopes are approved: events are already gated by scopes (ADR 0063), so a plugin that starts listening to a new event its approved scopes cover needs no new approval. The organization keeps the approved scopes with who approved them and when; turning the plugin off and on again does not ask again, and uninstalling forgets the approval.

When a plugin's files are replaced and its manifest now asks for a scope that was never approved, the plugin keeps running on what was approved: calls needing the new scope get the usual `403 insufficient_scope`, events only the new scope would cover are not sent, and Settings → Plugins shows "Needs approval" until an Owner or Admin approves the new scopes, which take effect at once. When the manifest asks for fewer scopes, the dropped ones are removed at once without anyone approving. The audit log shows turning on with the approved scopes, approving more (who, which scopes added, the full list after), and scopes dropped by the plugin asking for fewer (by System, as the drop happens when PaperStack takes the new version in at start-up, ADR 0077).

## Considered Options

- **Ask on every turn-on**: teaches admins to click "Approve" without reading.
- **Approve only some scopes**: the plugin's code expects every scope it lists, so it would be on but half broken, failing in odd places.
- **Turn the plugin off until the new scopes are approved**: a routine update would silently stop work that was already approved, such as tagging, until someone noticed.
- **Stop all its calls and events until approved**: the same gap, with the plugin looking on but doing nothing.

## Consequences

- A plugin author must expect a newly asked-for scope to be refused until approved, and handle that `403`.
- The organization's plugin record holds the approved scopes separately from what the manifest asks for; "Needs approval" is the gap between the two.
