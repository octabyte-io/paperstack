# Changes to /api/v1

New endpoints, fields, error codes and enum values may appear in any release. Write your script to ignore what it doesn't know, and it keeps working.

No 1.x release breaks `/api/v1`, except with the smallest change that closes a security hole, which the release notes list under "Changes that may break plugins or scripts". A script made for a 1.x release keeps working on every later 1.x. The Developer guide's [New PaperStack versions](https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.1/docs/guide/developer/new-paperstack-versions.md) page says exactly what is promised and what counts as breaking.

An endpoint with a better replacement may be marked deprecated. It shows a "Deprecated" badge here and is marked `deprecated: true` in the OpenAPI file, and its description says what to use instead and since which release. It keeps working until PaperStack 2.0, so move off it in your own time.

An endpoint marked "Experimental" in these docs may change or go away in a minor release (never a patch), and its release notes say so. Nothing is experimental at 1.0. When an experimental endpoint becomes stable, its path stays the same, so a script calling it keeps working.
