# Every endpoint has a hand-written operation id, summary and group

Each endpoint is named in the API docs next to its handler, with `@Endpoint()`: a stable operation id written by hand, verb then noun in camelCase (`listDocuments`, `uploadDocument`, `moveDocumentToTrash`, `addDocumentVersion`); a short summary, verb first, in sentence case with no full stop ("List documents", "Restore a version"); the longer description, which replaces the handler's code comment so it is written once; and, for a public endpoint, exactly one area from a fixed list kept in one place in the api, in this order: Me, Documents, Versions, Search, Folders, Tags, Fields, Access, Trash, Team, Audit log, Organization. Several controllers may share an area (document and folder access go under Access, field options under Fields, thumbnails under Versions, upload limits and duplicate checks under Documents). We chose hand-written ids over ids made from class and method names (Nest's `DocumentsController_list`) because client tools name their methods after them, so a refactor must never rename them; and over group-dot-verb ids because plain verb-then-noun names read well as method names.

## Consequences

- Changing a public operation id after a release is a breaking change, which the release's breaking-change check treats as an error. Summaries, descriptions and areas may change freely.
- Internal endpoints follow the same id and summary rule, since web's types use their ids too, but carry no area.
- No hand-written examples: the docs page builds example bodies from the schemas.
- A later Events section of the docs goes after the 12 areas, not among them.
