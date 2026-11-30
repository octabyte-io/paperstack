# A plugin sees everything that is not limited, and nothing that is

A plugin acts as itself, not as a person, so Sight (ADR 0038) gets a third kind of viewer next to "the Owner and Admins see everything" and "a person sees what their access allows": **a plugin** sees every folder and document that is not limited and nothing that is. Every limited folder, everything inside it, and every limited document (ADR 0039) is hidden from it, in every organization where it is turned on. Inside what it sees there is no folder level and the organization's default level does not apply: its approved permissions are its only limit, and they only ever narrow what Sight allows, never add. The rule is fixed; the Owner and Admins can't widen or narrow it. We chose this over letting a plugin see everything like an Admin (Atlassian Forge's `asApp()` did that and later had to add a way for admins to block apps from chosen spaces), because a limited folder or document promises its people that nobody else sees it, an add-on included. We also chose it over making the admin pick folders when turning a plugin on, which is extra setup for every plugin. The cost: a plugin does nothing inside private folders, so auto-tagging skips Ali's "Payroll" folder until it is opened up or the files are tagged by hand.

## Considered Options

- **Whole organization, like an Admin**: simplest, but every private folder and limited document leaks to every plugin an admin turns on.
- **Only the folders the admin picks ("all folders" or "only these", private ones only if picked by name)**: the GitHub App model and the leaning in the research. It is kept as a later addition: it narrows or adds on top of this rule, so nothing here needs undoing.
- **The organization's default level as the plugin's level**: with a default of View, a plugin approved to change tags could tag nothing in open folders, and the admin's approval would quietly mean less than it says.

## Consequences

- A hidden folder or document answers a plugin's call with the same `404 folder_not_found` or `404 document_not_found` as one that never exists, as for people (ADR 0038). A plugin never gets `403 level_too_low`; a missing permission is its only `403`.
- A plugin gets no events at all about a folder or document hidden from it, so an event never gives away that a private document exists or when it changed. Whether it could see the thing is judged at the moment it happened, not at delivery, so it also works for things deleted for good: a document moved into a limited folder sends the plugin no "moved" event and is simply gone for it; one moved out of a limited folder into an open one sends "moved", and the plugin may work with it from then on although it never heard of the upload.
- Events not about a folder or document (tags, fields and the rest) are governed by the plugin's permissions alone.
- The "nothing reads documents without a Sight" safety net (`documentInUse`, `inUse`, the api test that lists every direct query) holds for plugins unchanged: code that lists documents for a plugin is the same code that lists them for a person.
