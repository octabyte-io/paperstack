# One public plugin SDK, and the plugin runtime stays inside the api

The spec lists three plugin packages (`plugin-sdk`, `plugin-types`, `plugin-runtime`); PaperStack ships one. `@octabyte-io/paperstack-plugin-sdk` is the only package a plugin author uses. It holds `definePlugin`, every type a plugin needs (the plugin context, the event types reused from the api client, the manifest type) and `manifest.schema.json`, generated from the same rules the api checks a manifest with. `apps/api` imports the same types from it. The code that finds plugin folders, checks manifests, starts each plugin's process and talks to it stays private in `apps/api`, which the worker is (see "The worker is a second way of starting the api and talks to the database and storage directly"). That includes the runner: the small entry file each plugin's process starts with, which loads the plugin, builds its context, calls the hook or handler and sends the answer back.

Like every public package, the SDK carries PaperStack's own version and is published by the release workflow (see "Public packages are published under @octabyte-io from the release workflow without a token"). A plugin lists it under `devDependencies` and `peerDependencies` and never ships it (see "Plugins arrive as ready-to-run folders read only at start-up"). When the plugin runs, the runner makes its imports of the SDK load PaperStack's own copy, so a plugin always runs with the SDK that matches the server. `definePlugin` only returns the plain object it is given, so a copy a bundler slipped in by mistake still works.

## What a plugin writes

`definePlugin({ onInstall, onEnable, onDisable, events })`, every part optional and every function async. `events` maps an exact event name to `(event, ctx) => ...`, with `event` typed by its name. Nothing from the manifest is repeated. New parts add their own keys, such as `jobs`.

Hooks, event handlers and jobs all get the same plugin context. It starts with `ctx.plugin` (name and version), `ctx.organization` (its id), `ctx.log` (`info`, `warn`, `error`, written to the worker's log under the plugin's name) and `ctx.signal`, which fires at the time limit or when the worker shuts down. The API client (`ctx.api`), plugin settings (`ctx.settings`), the plugin's database handle (`ctx.db`) and jobs (`ctx.jobs`) are added to the same context. Every field is plain data or an async call, and within a major version a field is only ever added, never renamed or removed.

A manifest points editors at the schema with `"$schema": "./node_modules/@octabyte-io/paperstack-plugin-sdk/manifest.schema.json"`: offline, and always matching the author's SDK. `$schema` is the one extra field the manifest check allows and ignores.

## Considered Options

- **Three packages as in the spec**: a `plugin-runtime` package only `apps/api` would ever use, and a `plugin-types` package the SDK would only pass on, add versions to keep in step without helping anyone.
- **The runner inside the SDK under a hidden entry**: authors would see code they never use, and every runner change would become an SDK change.
- **A CDN address for the manifest schema**: needs the internet and may not match the author's SDK version.
