# How a plugin works

This page explains what a plugin is made of and how PaperStack runs it: the manifest, the process
your code runs in, the scopes an admin approves, and the parts a plugin can have (calls, jobs,
commands, settings, secrets, plugin data and the plugins it needs).
[Build your first plugin](first-plugin.md) shows most of them at work; [Events](events.md) and
[UI extensions](ui-extensions.md) have pages of their own.

## A plugin is a folder

A plugin is one folder that PaperStack's admin puts into its plugins folder (see the Server guide's
[Plugins](../server/plugins.md) page):

- `manifest.json`: who the plugin is and what it asks for. PaperStack reads it without running any
  of your code.
- `package.json`: its npm name and version.
- `dist/`: your built JavaScript. `dist/index.js` default-exports what `definePlugin` returns:
  hooks, event handlers, jobs and calls, each one optional. `dist/ui.js`, the plugin UI file, holds
  your screens when you have any.
- `migrations/`: the SQL that makes your tables, when the plugin keeps [plugin data](#plugin-data).

`npm run build` (`paperstack build`) writes exactly this folder, `build/<name>/`, from your project.
It bundles every library your code imports from npm into `dist/`, except the plugin SDK, which
PaperStack supplies when it runs the plugin (so the SDK is a peer dependency). Libraries with
native code, ones that compile C or C++ when installed, are not supported.

## The manifest

The manifest's JSON Schema (`manifest.schema.json` in the SDK, which the scaffold's `manifest.json`
names in `"$schema"`) checks it as you type and explains every field. Its fields:

| Field          | What it says                                                                        |
| -------------- | ----------------------------------------------------------------------------------- |
| `name`         | The plugin's name, which never changes: lowercase letters, digits and single dashes |
| `version`      | The plugin's version, such as `1.2.0`, the same as in `package.json`                |
| `displayName`  | The name people see                                                                 |
| `description`  | What the plugin does, in a line, shown on its page in Settings → Plugins            |
| `paperstack`   | The PaperStack versions it fits (below)                                             |
| `scopes`       | What it may do through the API (see [Scopes and approval](#scopes-and-approval))    |
| `events`       | The events it hears (see [Events](events.md))                                       |
| `calls`        | What its buttons and sections run (see [Plugin calls](#plugin-calls))               |
| `jobs`         | Its background work (see [Jobs](#jobs))                                             |
| `commands`     | Buttons on its page that start a job (see [Commands](#commands))                    |
| `settings`     | Its settings form (see [Settings](#settings))                                       |
| `ui`           | What it adds to PaperStack's pages (see [UI extensions](ui-extensions.md))          |
| `requires`     | The plugins it needs (see [Needed plugins](#needed-plugins))                        |
| `experimental` | The experimental features it uses (see below)                                       |

PaperStack reads each plugin's manifest when the api and the worker start. A manifest with any
mistake (an unknown field, scope or event, a key used twice, a value too long) makes the plugin
"Can't be read" on Settings → Plugins, with every problem listed; PaperStack itself starts anyway.
`npm run build` and `npm run dev` run the same check first and print the same problems.

A manifest part added in a 1.x release may come out as experimental first: it may change or go
away in a minor release. To use one, name its feature in `experimental`, such as
`"experimental": ["<feature>"]`; a manifest that uses an experimental feature without listing it is
refused, so you never depend on one by accident. Nothing is experimental at 1.0, so leave the field
out until you need it. [New PaperStack versions](new-paperstack-versions.md#experimental-parts)
says more.

### The PaperStack versions a plugin fits

The manifest's `paperstack` is the range of PaperStack versions the plugin fits. Write the
version you build with as a lower bound within its major, `^1.4.0` for "1.4 or any later 1.x" (the
scaffold writes it, and the same as the SDK peer range). A prerelease of PaperStack is checked as the release
it previews, so a `^1.1.0` plugin fits `1.1.0-beta.1`. A plugin that doesn't fit is refused, and a
0.x plugin on PaperStack 1.x is told to ask its author for a 1.x version. A range with no upper
end, such as `>=1.0.0`, is accepted, but the manifest check warns that it would also load on the
next major, where breaks are allowed; `paperstack build` and `paperstack dev` print each warning.
What may change between versions is on [New PaperStack versions](new-paperstack-versions.md).

## Where your code runs

PaperStack has two server parts: the **api**, which answers the web app and scripts, and the
**worker**, which does the background work. The api never runs a plugin's code: it reads the
plugin's folder only as data. Your code runs in the worker, each plugin in a process of its own,
kept running while the plugin is on. One process serves every organization where the plugin is
on; `ctx.organization.id` says which one each piece of work is for.

The process starts with an empty environment: no database address, no secrets key, nothing of
PaperStack's own. It gets only what PaperStack hands it: its settings and secrets, its own database
login when it keeps plugin data, and a signed-in API client, `ctx.api`. Its memory is capped (256
MB unless the server sets `PLUGIN_MEMORY_MB`). A process that crashes or runs out of memory is
logged and started again on the plugin's next piece of work. So a broken plugin breaks only itself,
never the api, the worker or another plugin. It is not a security wall, though: the process can
still read files and use the network, which is why admins install only plugins they trust.

Three hooks run when the admin changes the plugin in an organization, each given in
`definePlugin`:

- `onInstall`, when it is installed (after its migrations ran);
- `onEnable`, when it is turned on;
- `onDisable`, after it was turned off, to tidy up.

A hook has 30 seconds. One that fails or runs out of time stops the install or the turn-on, and
the admin sees why; nothing stops a turn-off. Every part of a plugin is optional, and every
function in it is async.

## What a plugin sees

A plugin acts as itself, never as a person. It sees every folder and document in its organization
that is not limited, and nothing that is: a limited folder, everything in it and every limited
document answer `404`, exactly as if they didn't exist, and send the plugin no events. Within what
it sees, only its approved scopes limit it. The audit log names the plugin as the doer of its
changes.

## Scopes and approval

A plugin asks for the same scopes an access token holds, in the manifest's `scopes`. Each scope
lets `ctx.api` do more, and each event needs the scope that lets the plugin see its thing:
[Authentication](authentication.md#which-scopes-to-ask-for) lists them and says which to ask for.

The Owner or an Admin approves the scopes when they turn the plugin on, all of them or none: one
dialog lists the scopes and, for information, the events the plugin will hear. Turning it off and
on again doesn't ask again. When a new version of your plugin asks for a scope that was never
approved, the plugin keeps running on what was approved: calls needing the new scope are refused
with `403 insufficient_scope`, events only it would let the plugin see are not sent, and Settings →
Plugins shows "Needs approval" until an Owner or Admin approves it. So handle that `403` in a
version that asks for more. A version asking for fewer scopes loses the dropped ones at once.

No scope lets a plugin manage plugins, invite people, change roles or change the organization's
settings, so a plugin can't even ask for that.

## Plugin calls

A plugin call is code in your plugin that a button, a menu item or one of your sections runs, as
the person who clicked (see [UI extensions](ui-extensions.md)). Declare each call in the manifest's
top-level `calls` list:

```json
"calls": [
  { "key": "retag", "label": "Re-tag", "kind": "change" },
  { "key": "reason", "label": "Why it was tagged", "kind": "read" }
]
```

- `key`: the call's name, lowercase words joined by `-`, unique in the list.
- `label`: at most 40 characters; the audit log names the call by it.
- `kind`: `read` or `change`. A `read` call needs `documents.view` and the person must reach the
  document at View; a `change` call needs `documents.edit` unless `needs` names another action,
  and the person must reach the document at Edit.
- `needs`: one PaperStack action (see `actions` from `/manifest`); an unknown one makes the plugin
  "Can't be read".
- `where`: `document` (the default) for a call run on one document, or `settings` for a call your
  settings section runs, with no document. A document entry may name only a document call, and a
  settings section only a settings call. A settings call always needs `plugins.manage` (the Owner
  and Admins), so its `needs` may be left out or name only that.

PaperStack checks all of this on the server before your code runs: a person whose role lacks the
action is refused, and a document they or the plugin can't reach (in the Trash, limited, or in a
limited folder) answers as if it didn't exist. A document call sent no document, or a settings
call sent one, is refused too. Access tokens and plugin tokens can never run a call.

Write the code in `definePlugin`'s `calls`, by the same keys. A call gets where it runs (`where`),
the document's id (`null` for a settings call), the input (plain JSON, at most 64 KB; `null` when
none was sent) and the person who clicked (id, name and role), plus an event handler's context:

<!-- not a copy: the shape of a call, with its helpers left out -->

```ts
import { definePlugin, GiveUp } from '@octabyte-io/paperstack-plugin-sdk';

export default definePlugin({
  calls: {
    retag: async (call, ctx) => {
      if (call.where !== 'document') throw new GiveUp('Re-tag runs on a document.');
      ctx.log.info(`${call.person.id} asked to re-tag ${call.documentId}`);
      const tagged = await tagIt(ctx, call.documentId);
      if (!tagged) throw new GiveUp('The document is gone or in the trash.');
      return { message: 'Tagged PDF' };
    },
    // A settings call: no document, and it changes only the plugin's own data.
    'clear-history': async (_call, ctx) => {
      await ctx.db.delete(taggedDocuments);
      return { message: 'History cleared' };
    },
  },
});
```

The `where` check only tells TypeScript which kind of call it is: PaperStack never runs a document
call without a document.

- Answer plain JSON of at most 64 KB. For a button, a `message` in the answer (or a plain string)
  is shown to the person as a toast; otherwise the toast says "Done".
- Throw `GiveUp` with a readable message to fail the call: the person sees that message. Any other
  error fails it with a general one.
- `refusalOf(error)` answers `{ status, code, detail }` when PaperStack refused one of your
  `ctx.api` calls, such as `404 document_not_found`, and `undefined` for any other error, so you
  can give up, end quietly or let it be tried again. It works in hooks, handlers and jobs alike.
- The plugin acts as itself, never as the person: `ctx.api` is limited by the scopes the admin
  approved, and the person's facts are for showing and logging only.
- A call has 10 seconds and one try. At the limit `ctx.signal` fires; a call still running 10
  seconds later gets the plugin's process restarted. Start one of your [jobs](#jobs)
  (`ctx.jobs.start`) for slow work. A start past 1,000 runs waiting or running throws an error
  whose `message` is `tooManyRuns` ("Too many runs waiting"), so you can tell the person to try
  later.
- At most 20 calls of one plugin run at once; the next is refused until one ends.
- A change call writes a `plugin.call_run` entry in the audit log naming the person (and the
  document, or for a settings call the plugin); the changes your code then makes are logged with
  the plugin as their doer. A read call writes nothing.
- No call can save your plugin's settings: `ctx.settings` is read-only and `ctx.api` reaches no
  plugin endpoint. Only the generated settings form changes them, so a settings call changes only
  your plugin's own data.
- A call the manifest lists but your code lacks fails only that click.

## Jobs

A job is background work, such as tagging every document already there. List each in the
manifest's `jobs` (at most 20), with a `key` and a `label` the plugin's page shows:

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/manifest.json -->

```json
"jobs": [
  {
    "key": "tag-existing",
    "label": "Tag existing documents"
  }
],
```

and give its code in `definePlugin`'s `jobs`, by the same key. A run of a job first calls its
listing step, `items`, for the ids of what to work on, then its item step, `run`, once for each
id, each a **job item** tried on its own. A job with no `items` is a run of one item.

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.ts -->

```ts
jobs: {
  'tag-existing': {
    items: async (_input, ctx) =>
      (await ctx.api.documents.list({ query: { limit: 100 } })).items.map(({ id }) => id),
    run: (id, _input, ctx) => tagIfPdf(ctx, id),
  },
},
```

- A run is started by a [command](#commands), by a
  [list action](ui-extensions.md#list-actions), or by your own code with
  `ctx.jobs.start(job, input, { key })`, which answers the run's id at once. That works from an
  event handler, a call and `onEnable`, never from inside a job, `onInstall` or `onDisable`. The
  input is plain JSON of at most 64 KB. While a run started with the same `key` is waiting or
  running, a start answers that run instead of making a new one.
- An item that fails is tried again, 5 tries in all, the waits doubling from 30 seconds; throw
  `ItemFailed` to fail it at once. A failed item never stops the others, and a restart of the
  worker skips the items already done.
- An item has 30 seconds and the listing step 5 minutes; `ctx.signal` fires at the limit. For work
  too long for one item, an item step adds more items to its run with `ctx.items.add(ids)`, such
  as one item per page of a long file. A run holds at most 100,000 items.
- Only a few items of one plugin run at once, across every organization (2 unless the server sets
  `PLUGIN_JOB_CONCURRENCY`), and runs take turns item by item, so a short run never waits behind a
  long one.
- A plugin may have at most 1,000 runs waiting or running in one organization. Past that,
  `ctx.jobs.start` throws an error whose `message` is `tooManyRuns` ("Too many runs waiting").
- Turning the plugin off stops its runs for good. The plugin's page lists its runs, with their
  progress and failed items, for 30 days.

## Commands

A command is a button on the plugin's page in Settings → Plugins that starts one of its jobs, such
as "Tag existing documents". List each in the manifest's `commands`:

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/manifest.json -->

```json
"commands": [
  {
    "key": "tag-existing",
    "label": "Tag existing documents",
    "description": "Tags every PDF already here.",
    "job": "tag-existing"
  }
],
```

A command may also give the job a fixed `input`, and a `confirm` question asked first. Only the
Owner and Admins may press one, and not while its last run is still waiting or running. The job
gets the person who pressed it as `ctx.run.startedBy`.

## Settings

A plugin's settings show as a form on its page in Settings → Plugins, in the manifest's order. Each
has a `key` your code reads it by, a `type`, a `label` and an optional one-line `help`:

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/manifest.json -->

```json
"settings": [
  {
    "key": "tagName",
    "type": "text",
    "label": "Tag name",
    "default": "PDF"
  }
],
```

- The types are `text`, `number`, `toggle`, `select` (pick one of its `options`),
  `multi_select` (tick several) and `secret` (below).
- A setting marked `required` must be filled in before the plugin can be turned on; while one is
  missing, the plugin is held off and shows "Needs settings".
- Your code reads them as `ctx.settings`, read afresh as each run starts, so a save reaches the
  next run. A setting nobody saved takes its `default`. Pass their shape to `definePlugin` to have
  them typed, as in `definePlugin<{ tagName: string }>({ ... })`; PaperStack checks each value
  against the manifest, not against that shape.
- `ctx.settings` is read-only: only the form changes settings, never your code. Never reuse a
  setting's `key` for another meaning.

## Secrets

A setting of type `secret` holds something like an outside service's API key. An Admin types it in
the form, which never shows it again, or the server's admin sets it from a terminal. PaperStack
keeps it locked in its database. Your code reads it from `ctx.settings` as its real text, but
PaperStack shows `[secret]` in its place in everything it writes about a run: your log lines, what
you print, and a failed try's error. Printing `ctx.settings` shows `"[secret]"` too. That is where
the guarantee ends: nothing stops your code from sending a secret elsewhere, so send it only where
it is meant to go.

## Plugin data

A plugin can keep tables of its own in PaperStack's database, its **plugin data**. Describe them
with Drizzle, each with an `organizationId()` column from `@octabyte-io/paperstack-plugin-sdk/data`,
write their SQL with `drizzle-kit generate` into the plugin's `migrations/` folder, and use them
through `ctx.db`. Here a plugin notes each new document's file name:

<!-- copied from packages/plugin-sdk/src/testing/guide/notes/src/index.ts -->

```ts
export const notes = pgTable('notes', {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: organizationId(),
  text: text().notNull(),
});

export default definePlugin({
  events: {
    'document.created': async (event, ctx) => {
      const document = await ctx.api.documents.get({ path: { id: event.subject.id } });
      await ctx.db.insert(notes).values({ text: `Got ${document.fileName}` });
    },
  },
});
```

- The tables live in a PostgreSQL schema of the plugin's own, `plugin_<name>`. PaperStack runs new
  migrations at install and when the api starts after an upgrade, each once and never undone, so
  add a new migration file for each change.
- `ctx.db` reaches only your schema, and only the rows of the organization the work is for:
  PaperStack fills in `organizationId` and keeps every other organization's rows out. Each query
  may take 30 seconds.
- PaperStack's own data comes only through `ctx.api`: a query touching its tables fails with
  "permission denied". Keep its ids as plain values, never as foreign keys, and delete your rows
  about a thing when you hear it is gone (`document.deleted`, `tag.deleted` and the like). An API
  `404` for an id you hold also means "gone".
- Uninstalling asks the admin whether to keep the plugin's data or delete it; kept data is picked
  up again when the plugin is installed again.

The scaffold's README has the line that installs Drizzle and the rest, and
[Testing your plugin](testing.md#plugin-data-in-tests) shows how tests run your migrations.

## Needed plugins

A plugin can build on another, such as one that files the documents another has tagged. Name each
plugin it needs in the manifest's `requires`, with the versions that will do:

<!-- not a copy: one manifest line; the example plugin pdf-folder in PaperStack's repo needs auto-tag -->

```json
"requires": { "auto-tag": ">=1.0.0" }
```

A need is met only while the needed plugin runs in the same organization, at a fitting version.
Until then your plugin installs but can't be turned on, and a running one is held off ("Needs
auto-tag") and comes back by itself once the need is met again. Turning off a plugin others need
warns first, naming them.

## Log lines

What a plugin writes with `ctx.log.info`, `warn` and `error`, and what it prints with `console`,
goes to the worker's log as JSON lines tagged with `plugin` and the ids of the work it was written
in: the request id that started it, and the event, or the job run and item. A plugin's own api
calls show under the same request id. PaperStack shows each of the plugin's secrets as `[secret]`
and cuts a line at about 8 KB.

Name things by id only. A log line never holds names, titles, file names, email addresses, IP
addresses, document text, search words, passwords or tokens: write
`` `Tagged document ${id}` ``, never `` `Tagged ${document.fileName}` ``. Admins share logs when
they ask for help, and PaperStack can only enforce the secrets, the tags and the length, so the
rest is up to you. The official plugins follow the same rule.
