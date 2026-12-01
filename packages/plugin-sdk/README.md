# @octabyte-io/paperstack-plugin-sdk

Build a plugin for PaperStack, the self-hosted document manager. A plugin is a folder PaperStack's
admin drops into its plugins folder: a `manifest.json` saying what the plugin is and asks for, a
`package.json`, and built JavaScript. PaperStack runs the plugin's code in its worker, each plugin
in a process of its own, and supplies this SDK when it does, so list it as a peer dependency.

The quickest start is the scaffold, which writes a working plugin with its build, its tests and a
local PaperStack to try it on:

```sh
npm create paperstack-plugin@latest my-plugin
```

## What's in the package

| Entry                                                     | What it holds                                                                                                                                                                          |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@octabyte-io/paperstack-plugin-sdk`                      | `definePlugin`, `GiveUp`, `ItemFailed`, `refusalOf`, and the types of the plugin context (`ctx.api`, `ctx.db`, `ctx.settings`, `ctx.log`, …), and the field value rules (`valueRules`) |
| `@octabyte-io/paperstack-plugin-sdk/data`                 | The `organizationId()` column helper and `organizationSetting` for the plugin's own tables                                                                                             |
| `@octabyte-io/paperstack-plugin-sdk/manifest`             | `checkManifest`, the manifest types, the role table, the extension points and the icons PaperStack knows                                                                               |
| `@octabyte-io/paperstack-plugin-sdk/manifest.schema.json` | The manifest's JSON Schema, for your editor (`"$schema"` in `manifest.json`)                                                                                                           |
| `@octabyte-io/paperstack-plugin-sdk/ui`                   | `defineUI`, the section props and the Frost components, for a plugin UI file                                                                                                           |
| `@octabyte-io/paperstack-plugin-sdk/testing`              | `createTestEnvironment()` and `sectionProps()`, for testing the plugin and its sections with any test runner                                                                           |
| `@octabyte-io/paperstack-plugin-sdk/experimental`         | Experimental exports, reached only on purpose; empty while nothing is experimental                                                                                                     |

The types, with their doc comments, and the manifest's JSON Schema are the SDK's reference: your
editor shows them as you type.

## The Developer guide

How to write a plugin, step by step and in full, is in PaperStack's Developer guide:

- [Build your first plugin](https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.2/docs/guide/developer/first-plugin.md):
  from an empty folder to a tested, built plugin.
- [How a plugin works](https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.2/docs/guide/developer/how-a-plugin-works.md):
  the manifest, where your code runs, scopes, calls, jobs, commands, settings, secrets and plugin
  data.
- [Events](https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.2/docs/guide/developer/events.md):
  hearing events, their versions, delivery and order, and giving up.
- [Calling the API](https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.2/docs/guide/developer/calling-the-api.md)
  and [Authentication](https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.2/docs/guide/developer/authentication.md).
- [UI extensions](https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.2/docs/guide/developer/ui-extensions.md):
  buttons, menu items, sections, tabs and the Frost components.
- [Testing your plugin](https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.2/docs/guide/developer/testing.md):
  the test environment and everything it can do.
- [Publishing](https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.2/docs/guide/developer/publishing.md)
  and [New PaperStack versions](https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.2/docs/guide/developer/new-paperstack-versions.md).

## License

Licensed under Apache-2.0
