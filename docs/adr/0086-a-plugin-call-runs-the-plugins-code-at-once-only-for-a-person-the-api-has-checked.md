# A plugin call runs the plugin's code at once, only for a person the api has checked

A plugin's button or details-panel section reaches its code through a **plugin call**: the web app asks, the api checks, then asks the worker over the same Valkey ask-and-wait path the lifecycle hooks use (ADR 0070), and the plugin's own process runs the call and answers. The code lives in `definePlugin({ calls: { retag, reason } })`, shaped like `jobs`, and gets an event handler's context (`api` signed in as the plugin, `db`, `settings`, `log`, `signal`, `jobs`); a call the manifest names but the code lacks fails each click, and the plugin still loads. A call gets the id of the document its button sits on, an input from the plugin's UI of at most 64 KB of plain JSON, and the clicking person as plain facts (id, name, role); it answers plain JSON of at most 64 KB to the plugin's own UI code, or fails with a message the person can read (the SDK's `GiveUp`). The plugin still acts only as itself: the person's facts are for showing and logging, never for acting as them. Slow work starts a plugin job from inside the call.

We chose a call of its own over plugin commands and jobs because a job runs later and gives nothing back, while a section needs its data at once and a click needs an answer.

## The check on the server

A plugin token reaches more than the clicking person may (ADR 0085), so the gate is in the api, before any plugin code runs. The manifest names, per call, whether it `read`s or `change`s, and the one PaperStack action it needs (such as `documents.edit` for "Re-tag", `documents.view` for a section); a read call never needs more than `documents.view`. The api refuses unless the plugin is installed, on, not held off and not waiting for settings (the same `409` codes as plugin commands); the person's role holds that action (`403 not_allowed`); and the person reaches the document at the matching level (`404`, as for any hidden document). Calls the plugin then makes to the API are still limited by its approved scopes, so both the person and the plugin must be allowed.

## Endpoint

`POST /api/v1/plugin-calls/:plugin/:call` with `{ documentId, input }`, for both kinds. It is apart from `/api/v1/plugins`, so `plugins.manage` stays Owner and Admin only; it is labelled `@AnyRole()` (ADR 0013), with the per-call check in the service, as "owner protected" checks already are. Only a signed-in web session may call it: an access token or a plugin token gets `403`, so scripts don't press plugin buttons and plugins don't press each other's.

## Audit log

A change call writes one `plugin.call_run` entry with the person as doer ("Omar Ali ran Re-tag of Auto-tag by file type on Invoice.pdf") and sends no event, like `plugin.command_run`; the changes the plugin then makes are its own, with the plugin as doer (ADR 0076). A read call writes nothing. "Read" is a promise PaperStack can't enforce, but anything a read call changes through its token is still logged under the plugin. After a change call the web app reads the page again.

## Limits

- 10 seconds per call and one try, no retries. At the limit `ctx.signal` fires; a call still running 10 seconds later gets its process restarted, as for job items (ADR 0080).
- At most 20 calls of one plugin run at once; more get `429`.
- Worker down or no answer: `503 plugin_unavailable` ("Auto-tag can't answer right now, try again"). Time limit: `504 plugin_call_timed_out`. The plugin failed: `502 plugin_call_failed`, with its readable message when it gave one.
- A section whose read call fails shows a small "Couldn't load" note; the rest of the page keeps working.

## Considered Options

- **Reusing plugin commands and jobs**: no answer to show, and commands are admin-only and live on Settings → Plugins.
- **Recording the plugin's changes under the person**: against ADR 0076; the person asked, the plugin did it, and the two entries together say both.
- **Trusting the plugin to check the person**: every author would have to get it right, and a crafted request from a Viewer would reach plugin code.
- **Calls under `/api/v1/plugins`**: that path is `plugins.manage`, admin-only, and mixing per-call rights into it would blur that wall.
- **Letting access tokens press plugin buttons**: no need yet; it can be opened later without breaking anything.
