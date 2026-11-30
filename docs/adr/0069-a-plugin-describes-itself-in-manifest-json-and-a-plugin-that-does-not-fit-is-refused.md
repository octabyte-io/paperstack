# A plugin describes itself in `manifest.json`, and a plugin that doesn't fit this PaperStack is refused

Each plugin folder carries a `manifest.json` next to its `package.json`. PaperStack reads it at start-up, before loading any plugin code, and reads only `main` from `package.json` (where the code starts), ignoring that file's name and version. The manifest holds `name`, `version`, `displayName`, `paperstack` (the PaperStack versions it fits), `scopes` and `events` (both required, may be empty), and optionally `description`, `settings` and `commands`. A field PaperStack doesn't know makes the manifest unreadable, so a typo like `scope` shows at once. `definePlugin` repeats nothing from the manifest; a handler in the code for an event the manifest doesn't list makes the plugin unreadable, and a listed event with no handler only logs a warning.

A plugin's name is 2 to 40 lowercase letters, digits and single dashes, starting with a letter and not ending with a dash; it never changes, and the folder name doesn't have to match it. The same name becomes the handler `plugin:<name>` (ADR 0051) and the schema `plugin_<name>` with dashes turned into underscores (ADR 0062); underscores aren't allowed in names, so two plugins never share a schema. `version` is a semantic version (`1.2.0`, `1.2.0-beta.1`).

`paperstack` is an npm-style range (`^0.9.0`, `>=0.9.0 <0.10.0`) checked with prereleases counted against the running PaperStack version, the root `package.json` version a release must match. A plugin that doesn't fit is refused, not just warned about as the first design said: its code is never loaded and it can't be installed. Before 1.0, `^0.9.0` means 0.9.x only, so plugins are rebuilt for each minor release, as breaking changes are allowed then (ADR 0050).

A manifest may also hold `requires`, mapping each needed plugin's name to the versions that will do (`"requires": { "ocr": ">=1.2.0" }`); no field or `{}` means it needs nothing, and there's no cap on how many. Each range is read like `paperstack`: the same npm-style grammar, with prereleases counted. A key that isn't a valid plugin name, a range that isn't valid, or a plugin requiring itself makes the manifest unreadable, as does a loop (A requires B and B requires A, or a longer chain), which is found when the folder is read at start-up and marks every plugin in it "Can't be read", naming the loop. A needed plugin that isn't in the folder is not a manifest problem: the plugin is listed and only blocked later, when its needs are checked.

Settings → Plugins shows two states that can't be installed, each also logged at start-up: "Can't be read", listing every problem at once (no or broken manifest, wrong or unknown fields, a bad or shared name, an unknown scope, an event its scopes don't cover per ADR 0063), and "Doesn't fit this PaperStack" ("needs ^1.2.0, this is 0.9.0").

## Considered Options

- **A `paperstack` block inside `package.json`**: one file, but npm names can be scoped (`@acme/ocr`) and still need a separate plugin name, and the long settings and commands lists crowd a file Node also reads.
- **Read from `definePlugin` in the code**: PaperStack would have to run a plugin's code to learn whether it fits, too late to refuse safely.
- **Only warn on a version mismatch**: code built for another API could quietly damage documents; n8n refuses the same way.
- **`dependencies` for the needed plugins**: the same word in `package.json` means "npm, download these", but PaperStack never installs a needed plugin for you.
- **Needed plugins as a list of `{ name, version }` objects**: longer to write, and the same name could be listed twice.

## Consequences

- What happens to a plugin already installed that stops fitting after a PaperStack upgrade is the plugin lifecycle's to decide, not this record's.
- The manifest's JSON Schema is published for editors, from whichever plugin package carries the shared types.
