# New PaperStack versions

This page says what PaperStack promises your plugins and scripts across its versions, how to move
a plugin to a new version, and every change a release makes on purpose to something it promises.

## The compatibility promise

One promise holds for all of 1.x: a plugin or a script made for a 1.x release keeps working on
every later 1.x.

### The one rule

A change is **breaking** if a plugin or script that uses only what these docs promise can stop
working, or stop compiling, after the upgrade. No 1.x release makes one, with one exception: the
smallest change that closes a security hole which can't be closed any other way, with a line in
the release notes saying what broke and why. Anything else waits for PaperStack 2.0, and 2.0 may
only remove parts that were deprecated in a 1.x release, with their replacement already there.

### What is promised

- **`/api/v1`**: every endpoint in the API docs (the public OpenAPI file), with its inputs, its
  answers and its error codes.
- **Events**: each event name and version, with the shape of its data.
- **The plugin SDK** (`@octabyte-io/paperstack-plugin-sdk`): every export of its entries: `.`
  (`definePlugin` and everything in `ctx`), `/data`, `/manifest`, `/ui` (the component names and
  their props), `/testing` (the helpers' names, arguments and results), and its
  `manifest.schema.json`. If something isn't exported, it isn't promised.
- **The props a section gets** at each extension point (see [UI extensions](ui-extensions.md)).
- **The plugin manifest**: every field, and every extension point in `ui`: `ui.toolbar`,
  `ui.actions`, `ui.sections`, `ui.tabs`, `ui.facts`, `ui.listActions`, `ui.rowMenu` and
  `ui.settingsSections`.
- **The api client** (`@octabyte-io/paperstack-api-client`): every export of `.` and `/node`. Each
  generated method is promised exactly as its endpoint is, and the hand-written parts
  (`PaperStack`, the error types, paging and file answers) as they are.
- **The developer commands**, with every flag:
  - `create-paperstack-plugin`, with `--name`, `--display-name`, `--yes` (`-y`), `--no-install`,
    `--no-git`, `--help` and `--version`;
  - `paperstack build`;
  - `paperstack dev`, with `--port`, `--mail-port`, `--fresh` and `--verbose`;
  - the project files `paperstack build` and `paperstack dev` read: `manifest.json`,
    `src/index.ts`, `src/ui.tsx` and `migrations/`.
- **The built plugin folder** `paperstack build` writes: `manifest.json`, the trimmed
  `package.json` with `main`, `dist/index.js`, `dist/ui.js` and `migrations/`. A folder built with
  1.0's tools installs and runs on any 1.x, so admins can keep your release without a rebuild.

The admin side (the server's `paperstack` command, its `.env` settings and `compose.yaml`) is not
part of this promise.

### What counts as breaking

| Promise                             | Breaking                                                                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/api/v1`                           | Removing or renaming an endpoint, a field or an error code; a new required input; accepting less than before; an answer field that may now be missing        |
| Events                              | Removing or renaming a field, changing its type, a field that was always there becoming optional or empty, or removing a list value: these get a new version |
| SDK and `ctx`                       | Removing or renaming an export, method or option; a new required argument; accepting fewer kinds of input; returning a kind of value a plugin didn't expect  |
| Manifest                            | Refusing a manifest an earlier 1.x accepted, or changing what a field means                                                                                  |
| Extension points                    | Removing or renaming one, or removing or retyping a prop a section gets                                                                                      |
| `/ui`                               | Removing or renaming a component, or removing or retyping one of its props                                                                                   |
| `/testing`                          | Changing a helper's name, its arguments or what it answers                                                                                                   |
| Api client                          | What breaks its endpoint, and removing or retyping a hand-written part                                                                                       |
| Developer commands and built folder | A call above no longer accepted, a project file no longer read, or a built folder that no longer installs or runs                                            |

### What is not breaking

- Anything new: a new endpoint, field, export, option, manifest field, extension point or event.
- A new value in a list a plugin or script reads, such as a new error code or a new kind of change
  in an event. Ignore values you don't know.
- Bug fixes.
- `/testing` behaving more like the real PaperStack.
- The look of the `/ui` components.
- What the commands print, and the files the scaffold writes into a new project.
- Experimental parts (below).

### Deprecated parts

A part with a better replacement may be marked **deprecated**. It keeps working until PaperStack
2.0, so you move off it in your own time. Each mark names the replacement and the release it was
deprecated in, where you already look:

- **SDK, `/ui` and the api client**: a `@deprecated Use X instead (since 1.N)` tag, so your editor
  strikes the name through.
- **`/api/v1`**: `deprecated: true` in the OpenAPI file, the replacement in its description, and a
  "Deprecated" badge in the API docs.
- **Events**: a mark on the event version in the API docs, naming the version to listen to. The
  deprecated version is still sent.
- **Manifest fields and extension points**: `deprecated` in the manifest's JSON Schema, and
  `paperstack build` and `paperstack dev` print one line for each one your manifest uses, such as
  `Hello uses "commands[].confirm", deprecated since PaperStack 1.4: use X instead. It works until PaperStack 2.0.`

Every part deprecated in a release also gets its line under
[Allowed breaks and deprecations](#allowed-breaks-and-deprecations) below.

### Experimental parts

A part added in a 1.x release may come out as **experimental** first: it may change or go away in
a minor release (never in a patch), and the release notes say so under "Experimental changes". You
only reach one on purpose. Nothing is experimental at 1.0.

- **SDK and api client**: experimental exports live only in the `/experimental` entry
  (`@octabyte-io/paperstack-plugin-sdk/experimental` and
  `@octabyte-io/paperstack-api-client/experimental`), each with an `@experimental` tag. When one
  becomes promised, it moves to its usual entry and stays in `/experimental` too until 2.0, so
  your import keeps working.
- **Manifest**: list each experimental feature your manifest uses in its `experimental` field, such
  as `"experimental": ["<feature>"]`. A manifest that uses one without listing it is refused. The
  feature's part of the JSON Schema carries an `x-experimental` mark naming it.
- **`/api/v1`**: an experimental endpoint carries `x-experimental: true` in the OpenAPI file and an
  "Experimental" badge in the API docs. Its path stays the same when it becomes promised.
- **Events**: an experimental event version is marked "Experimental" in the API docs.

### What your plugin runs on

A plugin runs on libraries PaperStack hands it. The SDK's `peerDependencies` and `engines.node`
name them, so npm warns you about a mismatch:

| Library | For all of 1.x                                                                                                                                                   |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| React   | 19, for your sections. Fixes within 19 arrive in any release; React 20 reaches plugins only in PaperStack 2.0.                                                   |
| Drizzle | The plugins' own fixed line, `drizzle-orm` 0.45.x (bug-fix updates only), kept apart from the one PaperStack uses itself. Your tables and `ctx.db` share it.     |
| Node.js | `>=24`, on a Node LTS that is still supported (today Node 24). PaperStack may move to a newer LTS line, announced in the release notes at least one minor ahead. |

A fixed line moves within 1.x only to close a serious security hole that can't be patched any other
way, and the release notes say so. `pg`, PGlite and `@types/node`, used only in your tests and
types, are outside the promise.

### The PaperStack versions a plugin fits

Your manifest's `paperstack` range, and the same range for the SDK in your `package.json`'s
`peerDependencies`, say which PaperStack versions the plugin fits:

- Write the version you build with as a lower bound within its major: `^1.4.0` means 1.4 or any
  later 1.x. The scaffold writes `^<major>.<minor>.0` for both.
- A prerelease is checked as the release it previews: a `^1.1.0` plugin fits `1.1.0-beta.1`, and
  `1.0.0-rc.1` accepts and refuses plugins exactly as `1.0.0` does. A range of one exact version,
  such as `1.0.0-rc.1`, fits only that version.
- A plugin made for 0.x is refused on 1.x:
  `Hello was made for PaperStack 0.x and needs >=0.12.0 <0.13.0; this is 1.0.0. Ask its author for a 1.x version.`
- A range with no upper end, such as `>=1.0.0`, is accepted, but `paperstack build` and
  `paperstack dev` warn that the plugin would also load on PaperStack 2.0, where breaks are
  allowed: write `^1.0.0` instead.

### Event versions side by side

A released event name and version never changes its shape: a change that would break a listener
comes as a new version (see [Events](events.md#event-versions)).

A new version is sent next to the old one, and every version sent stays sent until 2.0. A bare
name, such as `"document.moved"`, hears the version sent at 1.0, for good; `"document.moved@2"`
hears version 2, and its handler is typed as exactly that version. You get each change once, in
the version you chose, and every version of one change carries the same event `id`. When a
version you listen to is replaced by a newer one, `paperstack build` and `paperstack dev` print
`Hello listens to document.moved version 1, which is replaced by version 2. Listen to "document.moved@2" to get it.`

### Fixes go to the newest 1.x

Only the newest 1.x minor gets bug and security fixes. Moving up within 1.x is always safe, so the
fix for a bug you meet on 1.3 is to upgrade to the newest 1.x.

## Moving your plugin to a new version

Your plugin's `package.json` pins the plugin SDK and the dev tools to the PaperStack version it was
made with, and `paperstack` in its `manifest.json` says which PaperStack versions it fits.

A plugin made for `^1.4.0` keeps working on every later 1.x, so you need do nothing when 1.5
comes out. To use something 1.5 added, or just to build and test against it, install its
SDK and dev tools at that exact version:

```sh
npm install --save-dev --save-exact @octabyte-io/paperstack-plugin-sdk@1.5.0 @octabyte-io/paperstack-plugin-dev@1.5.0
```

Raise `paperstack` in `manifest.json` and the SDK's `peerDependencies` range in `package.json` to
`^1.5.0` only once the plugin uses something new in 1.5. If your editor strikes through something
you use, it is deprecated: move to the replacement its note names when you can, as it works only
until PaperStack 2.0. For 2.0, read the list below, set both ranges to `^2.0.0` and fix what it
names.

Fix any type errors `npm run typecheck` finds, run `npm test`, and try the plugin with
`npm run dev`. Then publish the new version as [Publishing](publishing.md) shows.

## Allowed breaks and deprecations

One line per change a release makes on purpose to something PaperStack promises, and per part
marked deprecated, newest release first, each with what to do instead.

### Next release

- `PATCH /api/v1/documents/{id}`: its operation id `editDocument` is now `updateDocument`, like
  every other PATCH. In the api client, call `documents.update` instead of `documents.edit`.
- `GET /api/v1/documents/{id}/versions/{number}/thumbnail`: its operation id
  `getVersionThumbnail` is now `getDocumentVersionThumbnail`, like the other version operations.
  The api client's `versions.getThumbnail` keeps its name.
- `POST /api/v1/fields/{id}/options`: its operation id `addFieldOption` is now
  `createFieldOption`. In the api client, call `fields.createOption` instead of `fields.addOption`.
- `DELETE /api/v1/fields/{id}/options/{optionId}`: its operation id `removeFieldOption` is now
  `deleteFieldOption`. In the api client, call `fields.deleteOption` instead of
  `fields.removeOption`.
- `GET /api/v1/tags`: the `sort` value `most-used` is now `most_used`; send `sort=most_used`.
- `resources` and `routes` in the api client follow these renames: `resources.documents.update`,
  `resources.fields.createOption` and `resources.fields.deleteOption`, and the new operation ids in
  `routes`.
- `membership.created v1` is no longer sent: version 2 replaces it, without `role`, as a created
  event carries no starting values. Read the role from the membership (the team list), and listen
  to `membership.created` or `"membership.created@2"`. A manifest's `events[]` no longer takes
  `"membership.created@1"`: such a manifest is refused, so change the entry.
- `plugin.disabled v1` is no longer sent: version 2 replaces it, its `heldOffDependents` now a
  plain list of the held-off plugins' fixed names (such as `["summaries"]`), without their display
  names, as event data never holds names of things. Read a plugin's display name from the plugins
  list. No plugin hears plugin events, so this reaches only readers of the event catalogue.
  These are the last renames, so every name promised for 1.x uses PaperStack's own words.

- Plugin SDK `.` and `/testing`: `PersonRole` is gone; use `Role`, the same list of roles, now
  also exported from `.`. `CallPerson`'s `role` is a `Role`.
- Plugin SDK `.` and `/testing`: `JobSteps` is now `PluginJobCode`, matching `PluginCallCode`;
  `PluginJobs` holds `PluginJobCode`s.
- Plugin SDK `/manifest`: `SettingValue` is gone; use `PluginSettingValue` from `.`.
- Plugin SDK `/manifest`: the helpers only PaperStack itself used are no longer exported:
  `misfitLine`, `misfitWhy`, `keepsSavedValue`, `runValueOf`, `levelOfNeeds`, `callLevels`,
  `scopesHear`, `roleHolds`, `versionMeets`, `checkSettingsSave`, `settingValueSchema`,
  `hasDefault`, `isRequired`, `readEventEntry`, `SettingProblem` and `SettingsSaveCheck`. Use
  `checkManifest` and `paperstackFit`, which stay.
- Plugin SDK `/ui`: `PluginUI` (what `defineUI` takes) is now `PluginUIFile`. The manifest's
  `PluginUI` keeps its name.
- Plugin SDK `/ui` and `/testing`: `SectionDocument`'s `name` is now `title` and its `fileType`
  is now `extension`: read `document.title` and `document.extension` in your sections, and give
  them so in `sectionProps({ document })`.
- Plugin SDK `/testing`: `PluginCallMade` is now `ApiCallMade` and `TestEnvironment`'s `calls`
  is now `apiCalls`: write `ps.apiCalls` for the API calls your plugin made.
- Plugin SDK `/testing`: `PluginState`'s `'needs settings'` is now `'needs_settings'`, so
  `TestPlugin`'s `state` reads `needs_settings`.
- Api client `.`: `Flatten` is gone; use `Flat`, the same type. `RequestArgs` is built with it.
- Plugin manifest: `ui.sidebar` is now `ui.sections` (extension point `document.sidebar` is now
  `document.sections`): it is the document's details panel, not the left sidebar. The `ui` rule
  that needs a `file` for a section now looks at `ui.sections`.
- Plugin manifest: `ui.metadata` is now `ui.facts` (extension point `document.metadata` is now
  `document.facts`).
- Plugin manifest: extension point `document.context-menu` is now `document.row-menu`; its list
  stays `ui.rowMenu`. `extensionPoints` in `/manifest` lists the new names.
- Plugin manifest: setting types `choice` and `choices` are now `select` and `multi_select`
  (`settings[].type`, the JSON Schema's `settings[].oneOf[3]` and `settings[].oneOf[4]`), like the
  field types, and the SDK's `PluginSetting` type follows. Saved values are kept as they are.
