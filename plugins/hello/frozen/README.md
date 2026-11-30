# Frozen Hello

A built plugin folder is a promise: a folder built with 1.0 tools installs and runs on any 1.x
(ADR 0145). `build/frozen-hello/` holds the proof, exactly as `paperstack build` wrote it:
`manifest.json`, the trimmed `package.json` with `main`, `dist/index.js`, `dist/ui.js` and
`migrations/`. The api test `apps/api/src/plugins/frozen-hello.test.ts`, part of `pnpm check`,
drops it into a plugins folder as an admin would and checks that it installs, its migrations run,
its handler hears a new document, its call answers and its UI file is served in its frame page.

The source is Hello itself (`src/index.ts` bundles in `../src/index.ts`) plus what Hello leaves
out, so the folder has every part a built folder can have: a `document.created` handler, a
`greetings` table and a UI file with a "Hello" section. It is named `frozen-hello`, so it never
meets the Hello the other tests install.

## Frozen for 1.x

The built folder was refreshed one last time for 1.0.0, with the manifest's `paperstack` range
moved to `^1.0.0`. In 1.x it is never rebuilt: when the test fails, the change broke built folders
that admins already have, so change the server, not the folder.

It was built from the repo root with:

```sh
pnpm turbo run build --filter=@octabyte-io/paperstack-plugin-dev
cd plugins/hello/frozen
node ../../../packages/plugin-dev/dist/main.js build
```

That is `paperstack build`: it rewrites `build/frozen-hello/`. The whole folder is committed as it
is, never edited by hand.
