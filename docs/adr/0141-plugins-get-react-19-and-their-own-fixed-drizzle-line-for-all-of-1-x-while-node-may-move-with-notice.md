# Plugins get React 19 and their own fixed Drizzle line for all of 1.x, while Node may move with notice

A plugin runs on libraries PaperStack hands it, so a new major of one of them can break the plugin even when PaperStack's own code is unchanged. For 1.x, each library is treated differently:

- **React:** plugin sections that aren't official run on React 19 for all of 1.x. Fixes inside 19 still arrive in any release, and React 20 reaches these plugins only in PaperStack 2.0. A sandboxed frame already ships its own React, built from the SDK's `/ui` code (see "A sandboxed plugin screen is one page per plugin, served by the api under the plugin's UI address"), so the web app's React can move freely. Official plugins share the app's React, but they ship with each PaperStack version and sit outside the promise.
- **Drizzle:** plugins get their own copy of `drizzle-orm`, kept apart from the one the api uses. The plugin runner resolves a plugin's `drizzle-orm` imports to this copy, and `ctx.db` is built on it, so a plugin's tables and its `ctx.db` still share one Drizzle. The line is fixed for all of 1.x. If Drizzle 1.0 is stable before PaperStack 1.0 ships, the copy is Drizzle 1.x and takes Drizzle's own non-breaking minors. Otherwise it is exactly 0.45.x and takes bug-fix updates only, because in 0.x every minor may break. A newer line reaches plugins only in 2.0. The api upgrades its own Drizzle whenever it likes.
- **Node:** a plugin runs on a Node LTS that is still supported, never below 24. PaperStack may move to a newer line within 1.x, but only to a line that is already LTS, announced in the release notes at least one minor release ahead. Holding Node 24 for all of 1.x would mean running plugins on a Node without security fixes once its support ends in April 2028.
- **Security escape hatch:** a fixed line (React 19, or the plugins' Drizzle line) may move to a newer major inside 1.x only to close a serious security hole that can't be patched any other way. The release notes say so loudly.
- **Where authors read it:** the SDK's `peerDependencies` (React, Drizzle) and `engines.node` are narrowed to the promised lines, so npm warns about a mismatch. The developer guide also carries a short "what your plugin runs on" table. `pg`, PGlite and `@types/node` are used only in an author's own tests and types, so they sit outside the promise and their ranges may change in any minor.

## Considered Options

- **One Drizzle shared by the api and plugins, moving in a minor with notice**: simpler, with one copy in the worker. But Drizzle is still on 0.x, so any upgrade the api needs could break every plugin with its own tables inside 1.x.
- **Moving React in a minor and asking plugins to straddle both versions (Grafana's way with React 19)**: there is no need here, because the frame's React was always separate from the app's.
- **Holding Node 24 for all of 1.x**: either plugins would run on an unsupported Node, or there would be a 2.0 just for Node. Node majors very rarely break plain plugin code.
- **Leaving these libraries out of the promise**: a plugin could break on any update, which empties the 1.x promise for any plugin with screens or tables.
