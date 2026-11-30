# A document answer names its current version's id, so plugins can match version events

Versions are still addressed only by number (ADR 0025), but every document answer now also gives `versionId`, the id of its current version: the same id `document.created`, `version.created`, `version.text_saved` and `version.text_read` name a version by. This corrects ADR 0025's "the version row's id stays internal": events already hand it to plugins, and without it in an answer a plugin can't tell whether an event is about the current version, nor key its work the same way whether an event or a person started it. The AI plugin needs exactly that: one automatic run per version, a late event for an older version ignored, and "Suggest" reusing the run the upload started, all keyed by the one real version id.

## Considered Options

- **A stand-in key made by the plugin from the document id and version number**: no core change, but an event names only the version id, so the event path still can't learn the number, and one version could end up under two keys.
- **The id in the version history list too**: not needed yet; the current version is what plugins compare with. Add it when something needs an older version's id.
