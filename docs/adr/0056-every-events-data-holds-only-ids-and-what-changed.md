# Every event's data holds only ids and what changed

ADR 0048 set this rule for document events; it holds for every event in every area. An event's data holds ids and `changes`, each change as `{ from, to }` under the API's own field names, so a script can apply it to the objects the API answers with. It never holds names of people or things (except a renamed thing's own name inside `changes`), emails, invite links or tokens, passwords or secrets, IP addresses or browsers, file text, contents or notes. A created or deleted event carries no starting values (not a tag's colour, a field's type or an invite's role); a script that needs them reads the thing as it is now. People events point at the membership (subject kind `membership` and its id), never at a user: a user is never deleted and can be in several organizations, so the membership is the thing that changed. The audit entry keeps its `person` kind, and the recorder looks up the membership where the entry names the user.

## Consequences

- One Zod shape per event name and version gives two strictness levels. The recorder's check before saving is strict: unknown fields are refused and ADR 0048's 16 KB limit stays. The published JSON Schema and docs are open, so readers ignore what they don't know and a new field stays safe in the same version (ADR 0054). Plain `z.object()` gives a closed schema, so the published form is generated open on purpose.
- Invite events carry no email, link or token, so an event can never be used to join the organization; whether an email went out is a plain `emailSent` flag.
- Events can be stored, logged and passed on without becoming a second copy of private data; the audit entry stays the one place that remembers names as they were.
- Limited folders and documents hide nothing in events for now, since events hold no names or contents to hide.

## Considered Options

- **Starting values on created events** (a new tag's colour, a new field's type): saves a script one lookup, but every such value becomes part of a released shape that can't be taken back, and a handler may run later than the change anyway.
- **People events about the user**: matches the sign-in screen, but a user spans organizations and is never deleted, so a "user" event would mix what one organization changed with who the person is.
- **One strict schema everywhere**: simpler, but then any new field breaks scripts that validate against the published schema, and every addition would need a new version.

ADR number 0055 is intentionally left unused: it was set aside while these decisions were made and never recorded.
