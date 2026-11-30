# A test sets up through the API as a person, and settles to run the plugin

This is what a plugin author's test can do with `createTestEnvironment()` (the fake PaperStack in memory of ADR 0088, shipped in the SDK's `/testing` entry). Setup and reading go through the real api-client, signed in as a person. The plugin's work runs only when the test calls `settle()`. What only the plugin's side knows comes back as plain lists. We chose this so a test reads like what a person does on a real PaperStack, gets the right events, doers and refusals for free, and has one API to learn rather than a second seeding and reading API.

## Starting

- `await createTestEnvironment({ plugin, manifest, settings? })` returns one organization with the plugin installed and turned on: `onInstall` and `onEnable` have run. `{ enabled: false }` leaves it installed but off. `ps.plugin.install()`, `ps.plugin.enable()` and `ps.plugin.disable()` run one hook each. Each test makes its own environment, so there is no reset step. A test that needs the plugin working in two organizations makes two environments; plugin data alone may still show a second organization's rows, to prove they don't leak (ADR 0099).
- The manifest is the plugin's own `manifest.json`, checked as PaperStack checks it.
- **Scopes come only from the manifest**, all approved, with no separate option. To test a refusal, the test passes the manifest with a scope removed, and the plugin's call gets the real `403 insufficient_scope`. Actions that are in no scope are refused, as in the real api.
- **Needed plugins count as met.** The environment holds only the plugin under test, so a manifest's `requires` is checked as written but its needs are taken as met, with no stand-in plugins to set up. An author tests their own plugin; the needs rules (refusals, holds) are proven once, in the api's own tests.
- **Settings and secrets** go in `settings`, checked against the manifest as the real api checks them: a wrong type or an unknown key fails at once. Settings left out take their defaults. A missing required setting holds the plugin off as "needs settings". `ps.plugin.saveSettings({...})` changes them later, and the change reaches the next run. Secrets show as `[secret]` in the plugin's log.

## Setting up the world

- `ps.person` is the real api-client signed in as a ready Owner. `await ps.addPerson({ name, role })` returns another signed-in person. Uploading, tagging and limiting a document all go through the public API, person-only calls included, so the changes send the real events with the person as doer.
- The one extra helper is setting a document's text, because the fake never reads text out of files. An upload takes any bytes with a file name and type.

## Running the plugin

- **Events are sent by themselves** after every change, by a person or by the plugin, following ADR 0088's event rules. They wait until `await ps.settle()`, which runs everything waiting (events, then the job runs they start, until nothing is left), keeping each document's events in order. Because events wait, a test can stage a race: change the document again before settling. `await ps.sendEvent(event)` hands over one event by hand, for cases the fake can't produce, such as an older event version. It goes through the same rules.
- **Failed tries** are tried again the real number of times, but the waits between tries are skipped. `GiveUp` and `ItemFailed` stop at once. A failure never throws into the test; the test reads it from the lists below. There is no other time control.
- **Plugin commands**: `ps.plugin.pressCommand(key, { by })` starts the command's job as that person, who becomes `ctx.run.startedBy`. Only an Owner or Admin may press one. Jobs the plugin starts itself follow the real rules for run keys, input size, waiting runs, and where `ctx.jobs.start` throws.
- **Plugin calls** (ADR 0086, "A plugin call runs the plugin's code at once, only for a person the api has checked"): `ps.plugin.call(name, { documentId, input, as })` runs the api's checks (plugin on, the person's role, the person's access to the document) and returns the plugin's answer or the real error. Drawing the plugin's screens is not covered here.

## Reading what happened

- Documents, tags and the rest are read through `ps.person`, as they are now.
- Plain lists, checked with the test runner's own `expect` or `assert`:
  - `ps.calls`: each API call the plugin made, as method, path, status and error code.
  - `ps.log`: the plugin's log lines, as level and message.
  - `ps.failedEvents`: each event that failed, with its tries and error.
  - `ps.jobRuns()`: each job run, with its status, who started it, and its failed job items with their errors.

## Considered Options

- **Seeding helpers that skip the API** (`ps.seed.document(...)`): a second API to learn and keep in step, and it would skip the events, doers and refusals real setup makes.
- **Handling each event the moment the change returns**: simpler to write, but a test could no longer stage a race on purpose.
- **A scopes option apart from the manifest**: it could disagree with the manifest the plugin ships and hide a real missing scope.
- **Real waits between tries, or a fake clock**: the waits would take minutes, and the utilities work with any test runner, so there is no runner clock to lean on (ADR 0092, "The plugin test utilities ship inside the SDK and work with any test runner").
- **Throwing a plugin's failure into the test**: a test checking that a failure happens would have to catch it, and failures on other events would hide behind the first one.
