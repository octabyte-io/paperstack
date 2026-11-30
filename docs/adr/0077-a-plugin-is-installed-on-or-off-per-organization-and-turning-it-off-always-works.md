# A plugin is installed on or off per organization, and turning it off always works

Of the lifecycle's five steps (available, installed, enabled, disabled, uninstalled), only "installed" is saved: one row per plugin per organization holding the plugin's name (unique in the organization), the version taken in, an on/off switch, who installed it and when, who last turned it on or off and when, and the approved scopes with who approved them and when (ADR 0073). "Disabled" and "installed but never turned on" are the same: the switch is off. A plugin that is only in the folder is available and has no row; uninstalling deletes the row, and installing again starts a new one. Problems ("Can't be read", "Doesn't fit this PaperStack", "Missing", "Update failed", "Data is newer than this plugin", "Needs approval", "Needs settings") are worked out from the folder and the data, never saved as states. The full history lives in the audit log.

Only an Owner or Admin may see or change plugins, through one action, `plugins.manage`, which is in no scope, so neither an access token nor a plugin token can ever reach it. The endpoints are keyed by the plugin's fixed name: `GET /api/v1/plugins`, `GET /api/v1/plugins/:name`, `POST /api/v1/plugins/:name/install`, `POST /api/v1/plugins/:name/enable` (carrying the scope approval), `POST /api/v1/plugins/:name/disable` and `DELETE /api/v1/plugins/:name` (uninstall). Uninstall is offered only for a plugin that is off. A second change to the same plugin while one is running is refused ("Someone else is changing this plugin, try again").

## Order of each step

- **Install**: create the plugin's schema and run its migrations under the lock (ADR 0066), run `onInstall`, then save the row, the audit entry and the event in one transaction. A failing hook saves nothing and removes the schema if this install created it.
- **Enable**: the scope approval (ADR 0073), then `onEnable`, then the switch, approval, entry and event saved together. A failing hook changes nothing.
- **Disable**: in one transaction the switch goes off, the plugin's tokens end and its waiting event marks are dropped, with the entry and event; then `onDisable` runs as clean-up. Disable always succeeds: if the hook fails, times out, or the worker is down, the plugin is still off and the admin sees "Turned off, but the plugin's clean-up step failed", which the entry also notes.
- **Uninstall**: runs no hook. In one transaction it deletes the row (and so the approval), every setting and secret, ends the tokens, drops waiting marks and writes the entry and event. The plugin's own data (its schema, logins and migration journal) is left to the keep-or-delete choice (ADR 0082).

## New versions and held-off plugins

At api start PaperStack compares each folder's manifest `version` with each organization's saved one. When they differ, up or down, it takes the new version in by itself: migrations (ADR 0066), settings changes, dropped scopes or "Needs approval" (ADR 0073), then the saved version, with one entry by System. There is no Update button: replacing the folder and restarting is the update. Going back to an older version is allowed unless its data is newer.

An installed plugin whose folder goes missing, can't be read or no longer fits this PaperStack is held off: its row, switch, settings, approval and data stay as they are, but no hook, event or job of it runs (events arriving meanwhile are dropped, as when off) and it holds no token. The admin may still turn it off (no hook runs) or uninstall it, but not turn it on. A fixed folder and a restart bring it back exactly as it was, on if it was on.

## Audit log and events

Lifecycle entries have the subject kind `plugin`, whose id is the plugin's fixed name, so one plugin's history stays together across reinstalls; each keeps the display name of the moment.

| Activity                                   | Doer             | Event                |
| ------------------------------------------ | ---------------- | -------------------- |
| `plugin.installed`                         | person           | `plugin.installed`   |
| `plugin.enabled` (scopes approved then)    | person           | `plugin.enabled`     |
| `plugin.disabled` (clean-up failure noted) | person           | `plugin.disabled`    |
| `plugin.uninstalled`                       | person           | `plugin.uninstalled` |
| `plugin.scopes_approved`                   | person           | `plugin.updated`     |
| `plugin.scopes_dropped`                    | System           | `plugin.updated`     |
| `plugin.version_changed` (from, to)        | System           | `plugin.updated`     |
| `plugin.settings_changed`                  | person or System | none                 |

No scope covers `plugin.*` events, so plugins never hear them; they are for the event log and later webhooks.

## Considered Options

- **Saving "disabled" apart from "installed"**: no rule treats the two differently, so a third state would only be a way to disagree.
- **Uninstall straight from on, turning it off on the way**: one click could wipe the settings of a working plugin; WordPress also asks for Deactivate before Delete.
- **A failing `onDisable` blocks turning off** (ADR 0070 as first written): a broken plugin could then never be stopped, which is what the off switch is for.
- **An Update button or a confirm step for a new version**: restarting is already the only way a new folder arrives, so a confirm step would leave plugins stuck half taken in.
- **Turning off or forgetting a plugin that stops fitting**: a temporary folder mistake would turn into lost settings or a surprise for the admin.
- **One event per activity** (`plugin.scopes_approved`, `plugin.version_changed`): against ADR 0053; only on, off, in and out are worth a word of their own.
- **Letting access tokens manage plugins**: installing a plugin trusts its code, so a leaked script token must never reach it.

## Consequences

- ADR 0070's rule that a failed hook "changes nothing" now covers Install and Enable only (see its amendment).
- The plugin's Settings → Plugins page shows each problem on top of the saved on/off switch.

## Amendment: the clean-up step runs inside the turn-off transaction

"In one transaction ... then `onDisable` runs" can't hold together with "the entry also notes" how the clean-up went, since an audit entry is never changed once written. So `onDisable` runs inside the turn-off transaction, after the switch goes off, the tokens end and the marks are dropped, and before the entry and event are written: the one entry says whether the clean-up step failed. Turning off still always succeeds; a failing, timed-out or unanswered hook only adds the warning.

The cost: until the hook answers (at most the worker's answer limit), others still see the plugin as on, and the transaction holds its database connection and the plugin's row. If the api stops in that window, the switch stays on even though `onDisable` may have run. Revisit if ending the tokens or dropping the marks must take effect the moment the admin clicks.

Considered: writing the entry first and a second `plugin.cleanup_failed` entry after the hook (two entries for one click, and the first one would say nothing of the outcome); and changing the entry afterwards (entries are never changed).
