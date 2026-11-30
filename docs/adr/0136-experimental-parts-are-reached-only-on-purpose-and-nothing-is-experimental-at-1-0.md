# Experimental parts are reached only on purpose, and nothing is experimental at 1.0

At 1.0.0 every part of the 1.x promise is frozen and nothing is experimental: the official plugins already use all of it, and an experimental tag on a core part would only scare authors away. The experimental label is for new things added later in 1.x, and a plugin or script can only reach an experimental part on purpose:

- **SDK and api client:** experimental exports live only behind a separate `/experimental` import path, with an `@experimental` doc tag. When one graduates it moves to the main entry, and `/experimental` keeps re-exporting it until 2.0.
- **Manifest and extension points:** a plugin lists each experimental feature it uses in the manifest's `experimental` field (for example `"experimental": ["document.preview"]`), and PaperStack refuses a manifest that uses one without listing it.
- **`/api/v1`:** an experimental endpoint carries `x-experimental: true` in the public OpenAPI file and an "Experimental" badge in the API docs. Its path never changes, so graduating breaks no script.
- **Events:** an experimental event carries `experimental: true` in the event catalogue and shows it on the catalogue page.

An experimental part may change in any way, or be removed, in a minor 1.x release (never in a patch), and every such change gets a line in the release notes. Each one graduates or is removed by 2.0 at the latest, with no shorter deadline.

The promise itself covers every export of a public entry, with no "you shouldn't have imported that". If we don't want to promise something, we don't export it. The api client is frozen with `/api/v1`: a generated method is as frozen, or as experimental, as its endpoint. The `/ui` components freeze their names and props, but not their look. Fixing `/testing` to behave more like the real PaperStack is a fix, not a break. The developer commands freeze their names and flags, the project files they read and the plugin folder `paperstack build` writes. That folder (`manifest.json`, the trimmed `package.json`, `dist/index.js`, `dist/ui.js`, `migrations/`) is a promise of its own, because every install copies it. What the commands print, the files the scaffold writes and the images `paperstack dev` runs stay free to change. `/ui/build` stops being public, because how a plugin is built belongs to the PaperStack version (see "A plugin project is bundled by `paperstack build` into the one folder dev mounts and installs copy").

## Considered Options

- **A name prefix such as `__experimental` or `experimental.document.preview`**: WordPress found that people used prefixed names anyway, and those names became public API in practice. Graduating would also mean a rename.
- **A separate API path such as `/api/v1/experimental/...`**: graduating would move the endpoint and break every script calling it.
- **Marking the newest 0.x parts experimental at 1.0**: this would weaken the very promise 1.0 exists to make, for parts the official plugins already rely on.
