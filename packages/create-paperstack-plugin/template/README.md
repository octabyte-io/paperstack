# {{displayName}}

A PaperStack plugin, `{{name}}`. It writes "New document <id> (<file type>)" to the log each
time a document is added, and puts a "Say hello" button on every document that answers
"Hello from {{name}}".

## Commands

- `npm run dev` builds the plugin and starts a whole PaperStack on your computer with it installed
  and turned on (Docker must be running). When it's ready it prints the web address
  (http://127.0.0.1:3000), how to sign in (`dev@example.com` / `paperstack-dev`) and the address of the
  mail catcher (http://127.0.0.1:8025), which catches every email PaperStack sends. It keeps
  watching: each save rebuilds the plugin and restarts only what the change needs. Your plugin's own
  log lines show tagged with its name. Press Ctrl+C to stop; your documents are kept for next time
  (`npm run dev -- --fresh` starts over with nothing).
- `npm run build` checks the types and writes the ready-to-run plugin folder, `build/{{name}}/`. It
  prints `Built build/{{name}} in 0.4 s`, or the errors it found, and then writes nothing.
- `npm test` runs the plugin's tests once, with only Node: no Docker and no running PaperStack.
  `npx vitest` keeps them running and runs them again on each save.
- `npm run typecheck` checks the types, tests included. It prints nothing when they're fine.

## Files

- `manifest.json`: who the plugin is and what it asks for: its name, the PaperStack versions it
  fits, its scopes, the events it hears, its calls and its button. Your editor checks it as you type.
- `src/index.ts`: what PaperStack runs; it hands every part to `definePlugin`.
- `src/events.ts`: what happens on each event, here `document.created`.
- `src/calls.ts`: what the buttons run, here `hello`. PaperStack shows the answer's `message` as a
  toast.
- `src/index.test.ts`: the plugin's tests (see "Testing" below). `npm run build` leaves test files
  out, and `npm run dev` doesn't restart when you edit one.
- `package.json`: the scripts above, and the plugin SDK and dev tools at the PaperStack version this
  plugin is made for.
- `tsconfig.json`: strict TypeScript settings, the same for your editor and the commands.

## Testing

`src/index.test.ts` starts a test environment with `createTestEnvironment` from
`@octabyte-io/paperstack-plugin-sdk/testing`: a PaperStack kept in memory, with the plugin installed
and turned on. A test sets things up as a person would through `ps.person` (here with its own small
`upload` helper), lets the plugin handle what that caused with `await ps.settle()`, then checks
plain lists such as `ps.log`, or runs a call with `ps.plugin.call`. Copy a test to start a new one.

The tests run with [Vitest](https://vitest.dev). The test environment works the same under Jest or
Node's own `node:test`, if you'd rather use one of those.

More: [how to test a plugin](https://github.com/octabyte-io/paperstack/blob/v{{version}}/docs/guide/developer/testing.md).

## Growing the plugin

Each part below ends with a link to PaperStack's Developer guide, which explains it in full.

### Ask for a scope

A scope lets the plugin do more through `ctx.api`. Add it to `scopes` in `manifest.json`; whoever
turns the plugin on approves it.

```json
"scopes": ["documents:read", "tags:write"]
```

More: [how scopes work](https://github.com/octabyte-io/paperstack/blob/v{{version}}/docs/guide/developer/authentication.md#which-scopes-to-ask-for).

### Hear another event

List it in `events` in `manifest.json` (its scope must let the plugin see the thing), then add its
handler to `src/events.ts`:

<!-- not a copy: a recipe to add to src/events.ts -->

```ts
'document.deleted': async (event, ctx) => {
  ctx.log.info(`Deleted for good: ${event.subject.id}`);
},
```

More: [what an event handler gets](https://github.com/octabyte-io/paperstack/blob/v{{version}}/docs/guide/developer/events.md#hearing-an-event).

### Add a setting

Settings show as a form on the plugin's page in Settings → Plugins. Add one to `manifest.json`:

```json
"settings": [{ "key": "greeting", "type": "text", "label": "Greeting", "default": "Hello" }]
```

and read it as `ctx.settings.greeting`. Pass its shape to `definePlugin<{ greeting: string }>(...)`
to have it typed.

More: [how settings work](https://github.com/octabyte-io/paperstack/blob/v{{version}}/docs/guide/developer/how-a-plugin-works.md#settings).

### Add a description

One line saying what the plugin does, shown on its page in Settings → Plugins:

```json
"description": "Says hello on every document."
```

More: [what the manifest can say](https://github.com/octabyte-io/paperstack/blob/v{{version}}/docs/guide/developer/how-a-plugin-works.md#the-manifest).

### Keep data of your own

A plugin can keep its own tables in PaperStack's database (its plugin data). First install Drizzle
with pg (node-postgres, which `ctx.db` is built on), PGlite (PostgreSQL inside Node), on which the
tests run the plugin's migrations, and drizzle-kit, which writes those migrations:

```sh
npm install --save-dev "@electric-sql/pglite@{{pgliteRange}}" "drizzle-orm@{{drizzleRange}}" "pg@{{pgRange}}" drizzle-kit
```

Describe the tables with Drizzle, using `organizationId()` from
`@octabyte-io/paperstack-plugin-sdk/data`, write the SQL with `drizzle-kit generate` into
`migrations/`, and use them through `ctx.db` (and in tests, `ps.db`):

<!-- not a copy: a recipe; the SDK’s tests run the same kind of table -->

```ts
import { organizationId } from '@octabyte-io/paperstack-plugin-sdk/data';
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';

export const notes = pgTable('notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: organizationId(),
  text: text('text').notNull(),
});
```

PaperStack runs new migrations when it starts. Add a new migration file for each change: a file that
already ran is never run again.

More: [how plugin data and its migrations work](https://github.com/octabyte-io/paperstack/blob/v{{version}}/docs/guide/developer/how-a-plugin-works.md#plugin-data).

### Add a section to the document's side panel

A section is drawn by your own React code. Install React (`npm install -D react @types/react`;
`tsconfig.json` already sets `"jsx": "react-jsx"` for it), add `src/ui.tsx`:

<!-- not a copy: a recipe for a first section -->

```tsx
import { defineUI } from '@octabyte-io/paperstack-plugin-sdk/ui';

function Notes({ document }: { document: { title: string } }) {
  return <p>Notes on {document.title}</p>;
}

export default defineUI({ sections: { notes: Notes } });
```

and name it in `ui` in `manifest.json`; `npm run build` then also writes `dist/ui.js`:

```json
"ui": {
  "file": "dist/ui.js",
  "toolbar": [{ "key": "say-hello", "label": "Say hello", "icon": "hand", "call": "hello" }],
  "sections": [{ "key": "notes", "title": "Notes" }]
}
```

More: [how plugin screens and sections work](https://github.com/octabyte-io/paperstack/blob/v{{version}}/docs/guide/developer/ui-extensions.md#sections-and-defineui).

## Libraries

Any library from npm is bundled into the plugin by `npm run build`. Libraries with native code (ones
that compile C or C++ when installed) are not supported.

## Installing on a real PaperStack

Pack `build/{{name}}` into a plugin archive and hand it over as [Publishing](https://github.com/octabyte-io/paperstack/blob/v{{version}}/docs/guide/developer/publishing.md) shows.

## Choosing a license

The plugin starts with no license (`"license": "UNLICENSED"` in `package.json`): it is yours, and
nobody else may use it yet. Before you share the plugin, choose its license: add a `LICENSE` file
with its text and name it in `package.json` (for example `"license": "MIT"`). Any license, or
none, is fine, closed source and paid included.

More: [the rules for plugins](https://github.com/octabyte-io/paperstack/blob/v{{version}}/docs/guide/licensing.md#plugins).

## Moving to the next PaperStack version

What a new PaperStack version means for the plugin, and how to move it: [New PaperStack versions](https://github.com/octabyte-io/paperstack/blob/v{{version}}/docs/guide/developer/new-paperstack-versions.md).
