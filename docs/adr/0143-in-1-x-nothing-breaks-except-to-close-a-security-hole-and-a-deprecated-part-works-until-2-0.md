# In 1.x nothing breaks except to close a security hole, and a deprecated part works until 2.0

From 1.0 the compatibility promise has one rule: a change is breaking if a plugin or script that uses only what the docs promise can stop working, or stop compiling, after the upgrade. Per promise that means: for `/api/v1`, the list in "Breaking `/api/v1` changes are allowed before 1.0 when recorded, and oasdiff catches them at release"; for events, the list in "A released event shape never breaks, and our own checker compares catalogues at release"; for the SDK and `ctx`, removing or renaming an export, method or option, a new required parameter, accepting fewer kinds of input or returning a kind of value a plugin didn't expect; for the manifest, refusing a manifest an earlier 1.x accepted or changing what a field means; for extension points, removing or renaming one, or removing or retyping a prop a section gets; for `/ui`, component names and props (not their look); for the developer commands, their names, flags, the files they read and the built plugin folder. Not breaking: anything new, a new value in a list a plugin or script reads (they are told to ignore values they don't know), bug fixes, `/testing` behaving more like the real PaperStack, the look of `/ui`, what commands print, the files the scaffold writes, and experimental parts (see "Experimental parts are reached only on purpose, and nothing is experimental at 1.0").

No 1.x release breaks anything on purpose, with one exception: the smallest change that closes a security hole which can't be closed any other way, with a release-notes line saying what broke and why. Anything else waits for a major release. We chose this over a deprecate-then-remove window inside 1.x (Backstage's way), because a plugin declares `^1.x.0` and must keep working on every later 1.x, and over promising no exception at all, because no project can keep a security hole open until 2.0.

**Deprecated** means: still works for all of 1.x, but use the named replacement instead. A deprecated part is never removed in 1.x, and 2.0 may only remove parts that were deprecated in a 1.x release with their replacement already there. Each mark names the replacement and the release it was deprecated in, and sits where that reader already looks:

- **SDK, `/ui` and the api client:** a `@deprecated Use X instead (since 1.N)` doc tag, so editors strike the name through.
- **`/api/v1`:** `deprecated: true` in the public OpenAPI file with the replacement in its description, and a "Deprecated" badge in the API docs.
- **Events:** a catalogue mark on the event version naming the version to listen to; it is still sent (see "After 1.0 every sent event version is kept until 2.0, and each plugin names the version it wants").
- **Manifest fields and extension points:** `deprecated` in the manifest's JSON Schema, and `paperstack build` and `paperstack dev` print one warning line when a plugin uses one.

There are no warnings in the running server's log (the admin reading it can't fix someone else's plugin) and no deprecation HTTP headers.

Only the newest 1.x minor gets bug and security fixes; moving up within 1.x is always safe, so the fix is to upgrade. A late patch on an older line stays possible under the image-tag rule but is never promised.

The promise is written on the Developer guide page "New PaperStack versions" (`docs/guide/developer/new-paperstack-versions.md`), its one home, written before 1.0 so it is true the day 1.0 ships; the `/api/docs` pages that still describe the before-1.0 rule are rewritten to the 1.x rule and link to it.

## Consequences

- The allowed-breaks file becomes one file for every promise (`/api/v1`, events, SDK, manifest, extension points). While the major version stays the same, the release check refuses any line in it except a security exception or a "the checker is wrong" line, each with its reason; only a release that raises the major may list real breaks. Experimental parts are skipped by the checks and never need a line. The file's place and line format are decided with the SDK, manifest and extension-point checks; how 1.0.0 itself passes its planned removals is decided with what is removed at 1.0.
- The draft release notes swap "API changes that may break scripts" for three headings: "Changes that may break plugins or scripts" (from the allowed-breaks file, usually "None." in 1.x), "Deprecated" (each newly deprecated part and its replacement) and "Experimental changes".
- This replaces the before-1.0 rule of "Breaking `/api/v1` changes are allowed before 1.0 when recorded, and oasdiff catches them at release" from 1.0 on.
