# Core sends `version.text_read` when a version's file text is read or given up on

Core reads a version's file text in the background, after `document.created` or `version.created` has already gone out, so a plugin that wants the words (the AI plugin first) used to find them `not_read_yet` with nothing telling it when to look again. Core now sends `version.text_read` the moment it saves a version's file text or gives up on it for good: data `{ versionId, state }`, where `state` is `read` (the words are saved, perhaps empty) or `failed`, the words the file text endpoints already use. It goes out for any version that is read: a new upload, a new version, a restored one, or one the catch-up picks up. It never goes out for a stored type core does not read (such as JPG and PNG), and never twice for one version, since its file text row is saved once. Plugins with `documents:read` hear it under the usual sight rule (ADR 0063, ADR 0067).

Events come only from audit entries (ADR 0041, ADR 0058), so each one comes with an audit entry `version.text_read`: doer System, subject the document, shown as "Read the words in version N" or "Couldn't read the words in version N". It is an ordinary entry, shown wherever entries are shown. That is one more line per upload, and it doubles as the answer to "why does search not find this file?".

## Considered Options

- **The plugin starts on `document.created` and its job retries until the text is read**: no core change, but a job item's 5 tries last about 7.5 minutes and a bulk upload's reading can take longer, so many documents would fail and need a hand-started retry; every try also costs a plugin slot. It also can't tell "still waiting" from "never read" (a JPG stays `not_read_yet` for good).
- **An event with no audit entry, or a hidden entry kind**: a quieter log, but a special case in the rule that every event comes from an entry.
- **Two events, one for read and one for failed**: two names for one moment; a `state` field says the same.

## Consequences

- The AI plugin listens only to `version.text_read` and acts on a document's first version only; later plugins needing file text use the same signal, and plugin text keeps its own `version.text_saved` (ADR 0116).
- A released event shape never breaks (ADR 0054), so `{ versionId, state }` is fixed once released.
