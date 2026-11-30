# A pick-several plugin setting is its own `choices` kind, with options fixed in the manifest

A plugin setting that holds several values, such as the OCR plugin's languages (English and German together), is a sixth setting kind, `choices`, next to `text`, `number`, `toggle`, `choice` and `secret`. It is open to every plugin, not only OCR. It reverses "no lists" from the v0.9 plugin settings work for this one shape only.

- **Shape**: `options` as for `choice` (value and label, in the order the form shows them). The value is always a list of option values, kept in the manifest's option order. The order people tick them in means nothing.
- **Rules**: `required: true` means at least one option must be ticked before the plugin can be turned on (the usual "Needs settings" hold). An optional `max` caps how many may be ticked. There is no `min`.
- **Default**: an optional list. Each item must be one of the options, used once, and the list may not be longer than `max`. A saved empty list means "none ticked" and is refused when the setting is required. Only `null` (reset) brings back the default. This is unlike `text`, where saving an empty value brings back the default.
- **An upgrade drops an option**: when a run's settings are read, a saved item that is no longer an option is left out and the rest are kept. If that leaves nothing, or leaves a required setting empty, the default is used, else the setting counts as missing, as with `choice`. The saved row is not rewritten, so the item comes back if the option returns.
- **Options are fixed in the manifest**: the form never asks the plugin or the server for options, so the manifest stays static and the form works while the plugin is off or its folder is missing. Whether a ticked value can actually be used (for OCR, whether a language is installed) is the plugin's own concern, not the settings system's.
- **Everywhere else it is the plain list**: the settings API reads and saves `["deu", "eng"]`, `context.settings` gives `string[]`, and `plugin.settings_changed` records the before and after lists (`null` for the default).
- **Form**: plain checkboxes for a short list, and a search box with removable chips for a long one. The web picks which one with a fixed cut-off of about 8 options. Plugins don't choose it.

## Considered options

- **A `multiple` switch on `choice`** (as JSON Schema forms and Home Assistant do): one kind fewer, but the value's type would depend on a flag, so plugin code could never be sure it got a list.
- **A `text` setting such as `eng+deu` checked by a pattern**: typos are caught only by the pattern, and it reads badly in the form and the audit log.
- **One `toggle` per language**: 100+ switches, and adding a language means a new manifest setting.
- **Options worked out at run time from what is installed**: a new kind of plugin call just to draw a form, and no form while the plugin is off.
