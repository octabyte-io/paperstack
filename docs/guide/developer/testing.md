# Testing your plugin

`createTestEnvironment()` from `@octabyte-io/paperstack-plugin-sdk/testing` gives a test a
PaperStack kept in memory, written for tests: one organization with your plugin installed and
turned on. Your plugin's code runs inside the test's own process with its real `ctx.api`, so
breakpoints work, and every request, page and refusal goes through the same api-client code as in
production. It needs only Node: no Docker and no running PaperStack, and a test takes tens of
milliseconds. It copies the refusals, limits, input checks and event rules of the PaperStack whose
version the SDK carries. A scaffolded plugin already has it set up: `npm test` runs its tests.

The examples below are Vitest tests of one small plugin, a PDF tagger: it tags each new PDF with
the tag its `tagName` setting names (`PDF` unless set), tags the PDFs already there when someone
presses its "Tag existing documents" command, and answers its `tagged` call with whether a document
has the tag. The test environment is always called `ps`. [Build your first plugin](first-plugin.md)
tests a smaller plugin the same way, step by step.

## Starting a test environment

Give `createTestEnvironment()` your plugin, as its main file exports it, and your manifest. The
manifest is checked as PaperStack checks it, so a broken one fails at once with PaperStack's own
message. `onInstall` and `onEnable` have already run when it answers; `enabled: false` leaves the
plugin installed but off.

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/start.test.ts -->

```ts
import { readFileSync } from 'node:fs';

import { createTestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { expect, it } from 'vitest';

import plugin from './index.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')) as {
  scopes: string[];
};

it('tags an uploaded PDF', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const file = new File(['%PDF-1.7'], 'Invoice.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  await ps.settle();
  const document = await ps.person.documents.get({ path: { id } });
  expect(document.tags.map((tag) => tag.name)).toEqual(['PDF']);
});
```

Each test reads "change, settle, check": set the world up as a person would, let the plugin work
with `await ps.settle()`, then read the world back. Start one environment per test: there is no
reset, and two organizations means two environments.

## Scopes and settings

The plugin's scopes come only from the manifest, all approved, so your tests can't disagree with
the manifest you ship. To see a call outside them refused with the real `403 insufficient_scope`,
pass the manifest with a scope taken out. A person-only call made by the plugin gets
`403 not_for_plugins`. The manifest's `requires` is checked as written: a name that isn't a plugin
name, a range that isn't a range, or the plugin needing itself fails at once, with PaperStack's own
message. But every need counts as met: the environment holds only your plugin, makes no stand-in
for the plugins it needs, and still turns it on and runs its handlers, so you test your plugin
alone. PaperStack itself keeps a plugin off until the plugins it needs are running.

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.test.ts -->

```ts
it('sees a scope it lacks refused for real', async () => {
  await using ps = await createTestEnvironment({
    plugin,
    manifest: { ...manifest, scopes: ['documents:write'] },
  });
  await upload(ps, 'Invoice.pdf');
  await ps.settle();
  expect(ps.apiCalls.at(-1)).toMatchObject({ status: 403, code: 'insufficient_scope' });
  expect(ps.failedEvents).toMatchObject([{ tries: 1 }]);
});
```

Pass settings and secrets in `settings`. They are checked against the manifest as a save in
Settings → Plugins is, so a value of the wrong kind or a key the manifest doesn't list fails at
once. Settings you leave out take their defaults; while a required one is missing the plugin is held
off and `ps.plugin.state` is `needs_settings`. A secret shows as `[secret]` in `ps.log`.
`ps.plugin.saveSettings({ ... })` saves as an admin does (`null` clears one back to its default),
and the next run gets the new values. A `multi_select` setting takes a list of option
values (`[]` for none ticked), and `ctx.settings` hands it over in the manifest's option order.
`ps.plugin.install()`, `ps.plugin.enable()` and `ps.plugin.disable()` run one hook each, to test
them one by one.

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.test.ts -->

```ts
it('takes its settings, and a change reaches the next run', async () => {
  await using ps = await createTestEnvironment({
    plugin,
    manifest,
    settings: { tagName: 'Scan' },
  });
  const first = await upload(ps, 'Invoice.pdf');
  await ps.settle();
  await ps.plugin.saveSettings({ tagName: 'Paper' });
  const second = await upload(ps, 'Receipt.pdf');
  await ps.settle();
  expect([await tagsOn(ps, first), await tagsOn(ps, second)]).toEqual([['Scan'], ['Paper']]);
});

it('fails at once on a setting the manifest doesn’t list', async () => {
  await expect(
    createTestEnvironment({ plugin, manifest, settings: { colour: 'red' } }),
  ).rejects.toThrow();
});

it('takes a pick-several setting as a list of its options', async () => {
  const languages = {
    key: 'languages',
    type: 'multi_select',
    label: 'Languages',
    options: [
      { value: 'eng', label: 'English' },
      { value: 'deu', label: 'German' },
    ],
  };
  await using ps = await createTestEnvironment({
    plugin,
    manifest: { ...manifest, settings: [languages] },
    settings: { languages: ['deu', 'eng'] },
  });
  await expect(ps.plugin.saveSettings({ languages: ['pol'] })).rejects.toThrow(
    'Languages can’t hold "pol"',
  );
});
```

## Setting up as a person

`ps.person` is the real api-client signed in as the organization's Owner: set the world up with the
same calls a person makes, person-only ones included, and every change sends its real events with
the person as the doer. `await ps.addPerson({ name, role })` adds an Admin, Member or Viewer and
answers their own signed-in client, allowed and refused as the real api allows and refuses them. An
upload takes any bytes with a file name and type, so "Invoice.pdf" needs no real PDF. A few small
helpers of your own, at the top of the test file, keep each test short:

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.test.ts -->

```ts
/** Uploads a made-up PDF named `name` as `as` (the Owner by default), and answers its id. */
async function upload(ps: TestEnvironment, name: string, as = ps.person) {
  const file = new File(['%PDF-1.7'], name, { type: 'application/pdf' });
  const { id } = await as.documents.upload({ body: { file } });
  return id;
}

/** The names of the tags on document `id`. */
async function tagsOn(ps: TestEnvironment, id: string) {
  const document = await ps.person.documents.get({ path: { id } });
  return document.tags.map((tag) => tag.name);
}
```

A Viewer can't upload:

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.test.ts -->

```ts
it('adds a Viewer, refused as the real api refuses them', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const viewer = await ps.addPerson({ name: 'Vera Lane', role: 'viewer' });
  await expect(upload(ps, 'Invoice.pdf', viewer)).rejects.toMatchObject({ status: 403 });
});
```

The test environment never reads text out of files. To test a plugin that reads a document's text,
set it with `ps.setText(id, text)`:

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.test.ts -->

```ts
it('sets a document’s text by hand', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const id = await upload(ps, 'Scan.pdf');
  ps.setText(id, 'Invoice 42, due in March');
  const text = await ps.person.documents.getText({ path: { id } });
  expect(text).toMatchObject({ state: 'read', text: 'Invoice 42, due in March' });
});
```

PaperStack sends `version.text_read` once it has read a version's words, or given up on them, so
a plugin can start on a document's words without waiting or asking again. The first `ps.setText`
of a version sends it with state `read`, and `ps.failText(id)` marks the words failed and sends it
with state `failed`, both by System and only once per version, as PaperStack reads a version once.
PaperStack never reads a JPG or PNG, so neither sends anything for one:

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.test.ts -->

```ts
it('starts on the words PaperStack read', async () => {
  const reader = definePlugin({
    events: {
      'version.text_read': async (event, ctx) => {
        if (event.data.state !== 'read') return;
        const { text } = await ctx.api.documents.getText({ path: { id: event.subject.id } });
        ctx.log.info(`Read ${String(text.length)} characters of ${event.subject.id}`);
      },
    },
  });
  await using ps = await createTestEnvironment({
    plugin: reader,
    manifest: { ...manifest, events: ['version.text_read'] },
  });
  const id = await upload(ps, 'Scan.pdf');
  ps.setText(id, 'Invoice 42, due in March');
  await ps.settle();
  expect(ps.log.map(({ message }) => message)).toEqual([`Read 24 characters of ${id}`]);
});
```

A plugin with `documents:write` that works words out itself (such as an OCR plugin) hands them in
with `ctx.api.versions.setPluginText`, and the test environment keeps them as PaperStack does: one
text per version for each plugin, replaced by its next hand-in, found by search and listed in the
text reads' `pluginTexts`. Each new text sends `version.text_saved` to other plugins, never to the
plugin that handed it in; the same text again sends nothing. `ps.setPluginText(id, 'ocr', text)`
hands text in for the current version as if another plugin, here `ocr`, had.

A new or restored version starts with its words not read yet, as in PaperStack, so the first
`ps.setText` after it sends `version.text_read` for that version. To work on an older version,
name it by number as the last argument: `ps.setText(id, text, { version: 1 })`,
`ps.failText(id, { version: 1 })`, or `ps.setPluginText(id, 'ocr', text, { version: 1 })` for a
late hand-in after version 2 was uploaded. Each sends its event with that version's id, and a
version the document doesn't have is refused.

## `settle()` and races

Every change, by a person or by the plugin, queues its events, and nothing runs until the test calls
`await ps.settle()`. Then the plugin handles every waiting event, then the job runs they started,
over again until nothing is left. As in PaperStack, each document's events come in order while
different documents run side by side, and the plugin hears an event only while it is on, only when
its manifest lists it and its scopes let it see the thing, and never one it caused itself. Change a
document twice, or upload two, before settling to stage a race: here both PDFs try to make the PDF
tag, one try loses with `409 tag_name_taken`, and the plugin finds the tag the other made.

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.test.ts -->

```ts
it('makes one PDF tag when two PDFs race to make it', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const first = await upload(ps, 'Invoice.pdf');
  const second = await upload(ps, 'Receipt.pdf');
  await ps.settle();
  expect([await tagsOn(ps, first), await tagsOn(ps, second)]).toEqual([['PDF'], ['PDF']]);
  expect(ps.failedEvents).toEqual([]);
});

it('does nothing before the test settles', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const id = await upload(ps, 'Invoice.pdf');
  expect(await tagsOn(ps, id)).toEqual([]);
});
```

`await ps.sendEvent(event)` hands the plugin one event as you give it, under the same rules (it
reaches the plugin only in the version its manifest entry hears), for cases the test environment
never makes itself, such as an event of an older shape.

## Retries

A failed try is tried again as often as PaperStack tries it (5 tries in all), without the waits, so
retries are tested in milliseconds. `GiveUp` fails an event at once, and `ItemFailed` a job item. A
failure never throws into your test, so one failure never hides another: read them from
`ps.failedEvents` and `ps.jobRuns()`. In the scope example above, the PDF tagger throws `GiveUp`
when refused for a scope, so its event fails at the first try; the failure switch under "Plugin
data in tests" shows all 5 tries.

## Commands and jobs

`ps.plugin.pressCommand(key, { by })` presses a command on the plugin's page as `by` (`ps.person`
when left out), as PaperStack does: it saves a waiting run of the command's job, with `by` as its
`ctx.run.startedBy`, and `settle()` works it. It is refused with the real api's error, as for a
Member or Viewer (`403 not_allowed`) or while the command's last run still waits or runs. Jobs your
plugin starts itself with `ctx.jobs.start` follow the real rules for run keys, input size and
waiting runs, and throw where PaperStack throws. An item step's `ctx.items.add(ids)` adds items to
its run right after itself, as PaperStack does, for work too long for one item's 30 seconds (one
item per page of a long file): ids the run already has are dropped, and past 100,000 items in the
run, or from a listing step, it throws.

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.test.ts -->

```ts
it('tags the PDFs already there when an Admin presses the command', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest, enabled: false });
  const id = await upload(ps, 'Invoice.pdf');
  await ps.plugin.enable();
  const admin = await ps.addPerson({ name: 'Ada Admin', role: 'admin' });
  await ps.plugin.pressCommand('tag-existing', { by: admin });
  await ps.settle();
  expect(ps.jobRuns()).toMatchObject([
    { status: 'finished', startedBy: { name: 'Ada Admin' }, failedItems: [] },
  ]);
  expect(await tagsOn(ps, id)).toEqual(['PDF']);
});

it('refuses a Viewer pressing the command', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const viewer = await ps.addPerson({ name: 'Vera Lane', role: 'viewer' });
  await expect(ps.plugin.pressCommand('tag-existing', { by: viewer })).rejects.toMatchObject({
    status: 403,
    code: 'not_allowed',
  });
});
```

`ps.plugin.startListAction(key, { documentIds, by })` starts one of your list actions on the
selected documents as `by` (`ps.person` when left out), as the documents list's selection bar does:
a new run of the action's job whose job items are exactly those ids, in that order, with the input
`{}` and no listing step; `settle()` works it, and `ps.jobRuns()` shows it with `startedHow:
'list_action'` and its `items`. It runs the real checks first and starts nothing when one fails:
at most 1,000 documents, each once; the plugin on and its required settings filled in; the
person's role holding the action's `needs`; fewer live runs than the cap; and every document in
use, reached at the level `needs` implies and seen by plugins (a limited one answers `404
document_not_found`, as a missing one does).

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.test.ts -->

```ts
it('tags the selected PDFs when a Member picks Tag these', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest, enabled: false });
  const first = await upload(ps, 'First.pdf');
  const second = await upload(ps, 'Second.pdf');
  await ps.plugin.enable();
  const member = await ps.addPerson({ name: 'Max Mill', role: 'member' });
  await ps.plugin.startListAction('tag-these', { documentIds: [first], by: member });
  await ps.settle();
  expect(ps.jobRuns()).toMatchObject([{ startedHow: 'list_action', items: [first] }]);
  expect([await tagsOn(ps, first), await tagsOn(ps, second)]).toEqual([['PDF'], []]);
});
```

## Plugin calls in tests

`ps.plugin.call(name, { documentId, input, as })` runs one of your plugin calls as the person `as`,
after the api's own checks: the plugin is on, its manifest lists the call, the person's role holds
the call's action, and the person reaches the document. It answers what your call answered, or
rejects with the real api's error.

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.test.ts -->

```ts
it('answers whether a document has the tag', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const documentId = await upload(ps, 'Invoice.pdf');
  await ps.settle();
  const viewer = await ps.addPerson({ name: 'Vera Lane', role: 'viewer' });
  expect(await ps.plugin.call('tagged', { documentId, as: viewer })).toEqual({ tagged: true });
});
```

A settings call (`where: "settings"` in the manifest) runs from your settings section, on no
document: call it with `{ where: 'settings', as }` and no `documentId`. Only the Owner and Admins
may run one; a Member or Viewer is refused with `403 not_allowed`, as the real api refuses them.

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.test.ts -->

```ts
it('counts the tagged PDFs for an Admin on the settings page, and refuses a Member', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  await upload(ps, 'Invoice.pdf');
  await ps.settle();
  const admin = await ps.addPerson({ name: 'Ada Admin', role: 'admin' });
  const member = await ps.addPerson({ name: 'Max Mill', role: 'member' });
  expect(await ps.plugin.call('count', { where: 'settings', as: admin })).toEqual({ tagged: 1 });
  await expect(ps.plugin.call('count', { where: 'settings', as: member })).rejects.toMatchObject({
    status: 403,
    code: 'not_allowed',
  });
});
```

`ps.plugin.facts(documentId, { as })` asks your fact lines as the document page and the details panel do, each call
they name once, and answers each line's text by its key (null when your call hides it). It rejects,
naming the line and why, when PaperStack would show a line as "couldn't answer": a value that is
missing, not text or null, over 200 characters or more than one line, or an answer that isn't an
object from line keys to text or null.

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.test.ts -->

```ts
it('shows the tag in its fact line', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const documentId = await upload(ps, 'Invoice.pdf');
  await ps.settle();
  expect(await ps.plugin.facts(documentId, { as: ps.person })).toEqual({ pdf: 'PDF' });
});
```

## The plain lists

What only the plugin's side knows comes back as plain lists, oldest first:

- `ps.apiCalls`: each API call the plugin made, as `method`, `path`, `status` and, when refused, `code`.
- `ps.log`: each line it wrote with `ctx.log`, as `level` and `message`.
- `ps.failedEvents`: each event it failed, as `event`, `tries` and `error`.
- `ps.jobRuns()`: each job run, with its `status`, who started it (`startedHow`, `command`,
  `startedBy`), its counts, its `problem` and its `failedItems` with their errors.

Check them with your runner's own `expect` or `assert`: there are no matchers to learn.

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.test.ts -->

```ts
it('lists what the plugin called and logged', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const id = await upload(ps, 'Invoice.pdf');
  await ps.settle();
  expect(ps.apiCalls.map((call) => `${call.method} ${String(call.status)}`)).toEqual([
    'GET 200',
    'GET 200',
    'POST 201',
    'PUT 200',
  ]);
  expect(ps.log).toEqual([{ level: 'info', message: `Tagged document ${id}` }]);
});
```

## Plugin data in tests

A plugin with a `migrations/` folder gets its real migrations run on PGlite, a real PostgreSQL
inside Node, as an install runs them: in the plugin's own `plugin_<name>` schema, through the same
table check with the same messages, with row-level security on and your code signed in as the plain
role, so touching PaperStack's own tables gets PostgreSQL's own "permission denied". A migration
that fails or is refused fails `createTestEnvironment()` with the install's message. The
migrations are read from the folder the tests run from, which is the plugin's own when `npm test`
runs them; pass `folder` when it isn't. Each environment gets a fresh database of its own.

Install PGlite, Drizzle and pg (node-postgres, which `ctx.db` is built on) as dev dependencies; a
test that needs PGlite without it fails with a message naming the package. A plugin without plugin
data never starts PGlite and doesn't need it.

```sh
npm install --save-dev "@electric-sql/pglite@0.5.8" "drizzle-orm@>=0.45.4 <0.46" "pg@>=8.23.1 <9"
```

`ctx.db` is the same node-postgres Drizzle handle as in production. `ps.db` is one more, used with
your own table objects to seed and read rows as the plugin does, in its organization (filled in by
itself); `ps.dbIn(organizationId)` is the same for another organization, to show rows never leak.
Here the plugin notes each new document's file name in its `notes` table:

<!-- copied from packages/plugin-sdk/src/testing/guide/notes/src/index.test.ts -->

```ts
await upload(ps, 'Invoice.txt');
await ps.settle();
const rows = await ps.db.select({ text: notes.text }).from(notes);
expect(rows).toEqual([{ text: 'Got Invoice.txt' }]);
expect(await ps.dbIn(crypto.randomUUID()).select().from(notes)).toEqual([]);
```

<!-- copied from packages/plugin-sdk/src/testing/guide/notes/src/index.test.ts -->

```ts
await ps.db.insert(notes).values({ text: 'Seeded' });
```

`ps.failDatabase(error)` makes every following statement of the plugin's `ctx.db` fail with
`error`, for failures PGlite can't cause, such as a lost connection; `ps.failDatabase()` with no
error lets them work again. `ps.db` is never affected.

<!-- copied from packages/plugin-sdk/src/testing/guide/notes/src/index.test.ts -->

```ts
ps.failDatabase(new Error('Connection lost'));
await upload(ps, 'Invoice.txt');
await ps.settle();
expect(ps.failedEvents).toMatchObject([{ tries: 5 }]);
```

PGlite takes a few seconds to start the first time in a test file (about half a second after), so
give those tests a longer time limit, such as `{ timeout: 120_000 }`. It has one connection, so the
plugin's transactions wait for each other rather than race.

## Closing it

`await using ps = ...` closes the environment at the end of the block, with no `afterEach`. Or
close it yourself with `ps.close()`:

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/index.test.ts -->

```ts
const ps = await createTestEnvironment({ plugin, manifest });
await ps.close();
```

A test environment left open never keeps the test run from ending.

## Kept simple on purpose

A few things the test environment doesn't copy, on purpose. PaperStack's own checks, run against
both the test environment and a real PaperStack, mark each of them, so don't write tests that
depend on them:

- Keeps placeholder previews: no document waits for a thumbnail.
- Keeps placeholder previews: every preview is one fixed picture.
- Keeps placeholder thumbnails: every version has one at once.
- Reads no text from files: a test sets a document’s text with ps.setText.
- Ranks search results more roughly and quotes no snippets of the file text; it finds the same
  documents.
- Ranks documents found by a plugin’s text roughly and quotes no snippets of it; it finds the same
  documents.
- Keeps audit entries simply: one per event, with no details and nothing of the request.
- Sends no email and no webhooks, and keeps no record of an event’s delivery.
- Keeps no rate limits and no brake, so a plugin’s calls are never slowed or refused for coming too
  fast.

## When a call isn’t answered

The test environment answers the whole public API a plugin may call. Should one of your calls still
find no answer, it fails with `501` and the code `not_supported_in_test_environment`, naming the call
and asking you to report it: it never makes up an answer, and tests can't plug in answers of their
own. Report it to the PaperStack project with the call the error names, and your PaperStack version.

## Test runners

Vitest, Jest and `node:test` all work: the test utilities import no test runner and hand back plain
data. The SDK is ESM only and needs Node 24 or newer.

- Vitest: `vitest run`, with no config.
- Jest: run it in its ESM mode, which needs Node's `--experimental-vm-modules` flag (below). For
  plain JavaScript tests, also set `"jest": { "transform": {} }` in `package.json`.
- `node:test`: `node --test`, checking with `node:assert/strict`.

```sh
node --experimental-vm-modules node_modules/jest/bin/jest.js
```

## Testing your screens

`sectionProps()` from `/testing` gives a ready props object for drawing one of your plugin sections
in a test, with any test runner and any renderer. Its `can()` follows PaperStack's real role rules
for the `role` you give (`member` when you give none), less any actions you list in `cannot`
(`cannot: ['tags.create']` for a person who may edit but not create tags; only `can()` follows
it). It fills in a person id and name,
`person.language` as `en`, and `plugin` from your `manifest`. Its `call()` gives back the answers
you set in `calls`; one with nothing set is refused, so a test notices a call it didn't expect.
`recorded` holds what the section did, as plain data: `calls` (each call made), `toasts` (the text of
each `toast()`, and the "Copied" of each `copyText()`), `copies` (the text of each `copyText()`) and
`refreshes` (how many times it called `refresh()`).

Draw the section with Testing Library (`npm install --save-dev jsdom @testing-library/react`). In
Vitest, the comment at the top of the file runs it in jsdom:

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/ui-start.test.tsx -->

```tsx
// @vitest-environment jsdom
import { sectionProps } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import ui from './ui.js';

afterEach(cleanup);

it('shows Tagged when the call says so', async () => {
  const props = sectionProps({ role: 'viewer', calls: { tagged: { answer: { tagged: true } } } });
  render(<ui.sections.tagged {...props} />);
  expect(await screen.findByText('Tagged')).toBeDefined();
  expect(props.recorded.calls).toEqual([{ name: 'tagged', input: null }]);
});
```

A call can be set to fail, too:

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/ui.test.tsx -->

```tsx
it('shows the message when the call fails', async () => {
  const failure = { code: 'plugin_unavailable', message: 'Try again' };
  const props = sectionProps({ calls: { tagged: { failure } } });
  render(<ui.sections.tagged {...props} />);
  expect(await screen.findByText('Try again')).toBeDefined();
});
```

A tab gets the same props as a section: pass `point: 'tab'`. A settings section gets no
`document`: pass `point: 'settings'` (the person is an Admin when you give no `role`). Its `call()`
then runs only your settings calls; a document call answers `{ ok: false, code: 'not_allowed' }`
without being sent, as PaperStack's settings page refuses it, once `env` or `manifest` says which
calls are which.

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/ui.test.tsx -->

```tsx
it('draws its tab with a section’s props', async () => {
  const props = sectionProps({ point: 'tab', calls: { tagged: { answer: { tagged: false } } } });
  render(<ui.tabs.details {...props} />);
  expect(await screen.findByText('Not tagged')).toBeDefined();
});

it('draws its settings section on no document, refusing a document call there', async () => {
  const calls = { count: { answer: { tagged: 2 } } };
  const props = sectionProps({ point: 'settings', manifest, calls });
  render(<ui.settingsSections.overview {...props} />);
  expect(await screen.findByText('2 documents tagged')).toBeDefined();
  expect(await props.call('tagged', null)).toMatchObject({ ok: false, code: 'not_allowed' });
});
```

PaperStack's own Auto-tag plugin tests its section, tab and settings section this way, in its
`src/ui.test.tsx`.

Given the test environment as `env`, `sectionProps({ env: ps, role, document })` adds the person
looking to it with that role (an Owner is `ps.person`). The props' `api` is then the environment's
api-client signed in as them, never reaching more than the person or your plugin's scopes, and a
`call()` with nothing set runs your plugin's real call, as `ps.plugin.call` does (a settings call on
no document, as the settings page sends it, so a settings section is tested the same way, with
`sectionProps({ env: ps, point: 'settings' })`). Without `env`, any
use of `api` fails at once, saying to pass `env`. It works in jsdom too, uploads and all:

<!-- copied from packages/plugin-sdk/src/testing/guide/pdf-tagger/src/ui.test.tsx -->

```tsx
it('draws the section with its real call, as the person looking', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const file = new File(['%PDF-1.7'], 'Invoice.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  await ps.settle();
  const document = { id, title: 'Invoice', extension: 'pdf', folderId: null, tagIds: [] };
  render(<ui.sections.tagged {...sectionProps({ env: ps, role: 'viewer', document })} />);
  expect(await screen.findByText('Tagged')).toBeDefined();
});
```

Two limits of PaperStack's page are copied, with the same failures, so you can test how your screen
handles them: a request over 64 KB fails as `request_too_large`, and one more while 20 `call` and
`api` requests wait fails as `too_busy`. A refused `call()` answers `{ ok: false, code, message }`; a
refused `api` request throws the api-client's `PaperStackConnectionError`, whose `cause` carries
the code. Every toast is recorded, and calls never time out here.

Not covered here: the frame your screen runs in, its look, the security rules around it and the
toast rate (in the app at most 3 toasts show per 10 seconds) are PaperStack's own promise, not
something your tests check. Use `paperstack dev` (`npm run dev` in a scaffolded plugin) to see the
screen for real.
