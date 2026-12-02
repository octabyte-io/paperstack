# Build your first plugin

On this page Maya builds the **Invoice checker**, a small plugin that does three things:

- When a document is added, it reads the document through the API.
- When the document's title says "invoice" (such as "Invoice March" or "ACME invoice 42"), it tags
  the document `invoice`.
- It shows a section on the document's page that says "Invoice" or "Not an invoice".

You go from an empty folder to a tested, built plugin. Every code block on this page is a copy of
part of a real example plugin that PaperStack's own checks type-check and test, so it works as
written.

## Before you start

You need:

- Node 24 or later.
- Docker, running. `npm run dev` starts a whole PaperStack on your computer in it.

## Make the project

```sh
npm create paperstack-plugin@latest invoice-checker
```

This makes the folder `invoice-checker` with a working plugin in it, installs its packages and
makes its first git commit. If npm warns that esbuild's install script was not run ("not yet covered
by allowScripts"), leave it: the build doesn't need it. It asks for the "Display name", the name people see, and suggests
`Invoice Checker`; type `Invoice checker`.

The starter plugin writes a log line for each new document and has a "Say hello" button. You will
replace both. The files you change:

- `manifest.json`: who the plugin is and what it asks for.
- `src/events.ts`: what happens on each **Event**.
- `src/calls.ts`: what the plugin answers its own screens.
- `src/index.test.ts`: the tests.

`src/index.ts` hands every part to `definePlugin`, and stays as it is.

## Start a PaperStack to try it on

```sh
cd invoice-checker
npm run dev
```

The first start takes a few minutes. When it's ready it prints the web address
(`http://127.0.0.1:3000`) and how to sign in (`dev@example.com` / `paperstack-dev`). Your plugin
is installed and turned on. Keep it running: each time you save a file, it rebuilds the plugin and
restarts what the change needs. Press Ctrl+C to stop.

## Hear an event

PaperStack sends an **Event** each time something happens, such as `document.created` when a
document is added. The plugin hears the events its manifest lists, and its scopes say what it may
do through the API. In `manifest.json`, set `scopes` and `events` to:

<!-- copied from packages/plugin-sdk/src/testing/guide/invoice-checker/manifest.json -->

```json
"scopes": ["documents:write", "tags:write"],
"events": ["document.created"],
```

`documents:write` lets it read documents and put tags on them, and `tags:write` lets it make the
`invoice` tag. Whoever turns the plugin on approves these scopes; `npm run dev` approves them for
you.

Add the rule the plugin checks titles with, in a new file `src/invoice.ts`:

<!-- copied from packages/plugin-sdk/src/testing/guide/invoice-checker/src/invoice.ts -->

```ts
// The Invoice checker's one rule, shared by its event handler and its call.

/** Whether a document's title says it is an invoice, such as "Invoice March" or "ACME invoice 42". */
export const isInvoice = (title: string) => /\binvoice\b/iu.test(title);
```

## Call the API

An event says what happened, not how things are now, so the handler reads the document afresh.
`ctx.api` is PaperStack's API client, already signed in as your plugin: no token, no address.
Replace `src/events.ts` with:

<!-- copied from packages/plugin-sdk/src/testing/guide/invoice-checker/src/events.ts -->

```ts
// What the Invoice checker does when a document is added: it reads the document through the API
// and tags it "invoice" when its title says so.
import type { EventHandlers, HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';

import { isInvoice } from './invoice.js';

/** The tag "invoice": the one there is (names match ignoring case), or a new one. */
async function invoiceTag(ctx: HandlerContext) {
  const { items } = await ctx.api.tags.list({ query: { name: 'invoice' } });
  return items[0] ?? (await ctx.api.tags.create({ body: { name: 'invoice' } }));
}

export const events: EventHandlers = {
  'document.created': async (event, ctx) => {
    const document = await ctx.api.documents.get({ path: { id: event.subject.id } });
    if (!isInvoice(document.title)) return;
    const tag = await invoiceTag(ctx);
    await ctx.api.documents.addTag({ path: { id: document.id, tagId: tag.id } });
    ctx.log.info(`Tagged document ${document.id} as an invoice`);
  },
};
```

A few things to know:

- If the handler fails, PaperStack tries it again later. So if two invoices arrive at once and
  both try to make the tag, the one that loses simply finds the tag on its next try.
- An event can arrive more than once, so handling it twice must be safe. Adding a tag that is
  already there is fine.
- Log lines name things by id only, never by title, file name or anything a person typed. Admins
  share logs when they ask for help.

Save, and wait for `npm run dev` to restart. Then sign in at `http://127.0.0.1:3000` and upload a
file named `Invoice March.pdf`. In a moment it carries the tag `invoice`, and the terminal shows
your log line, tagged with the plugin's name.

## Add a section to the document page

A section is your own React component, shown on the document's page under Tags. It gets
its data through a **plugin call**: code in your plugin that the section runs.

In `manifest.json`, replace `calls` and `ui` (the "Say hello" button goes) with:

<!-- copied from packages/plugin-sdk/src/testing/guide/invoice-checker/manifest.json -->

```json
"calls": [{ "key": "invoice", "label": "Is it an invoice", "kind": "read" }],
"ui": {
  "file": "dist/ui.js",
  "sections": [{ "key": "invoice", "title": "Invoice checker", "call": "invoice" }]
}
```

A `read` call runs only for people who may view the document. Replace `src/calls.ts` with the
call's code:

<!-- copied from packages/plugin-sdk/src/testing/guide/invoice-checker/src/calls.ts -->

```ts
// What the Invoice checker's section on the document page asks: whether the document it sits on
// is an invoice, by the same rule the event handler tags with.
import type { PluginCalls } from '@octabyte-io/paperstack-plugin-sdk';

import { isInvoice } from './invoice.js';

export const calls: PluginCalls = {
  invoice: async (call, ctx) => {
    if (call.where !== 'document') return { invoice: false };
    const document = await ctx.api.documents.get({ path: { id: call.documentId } });
    return { invoice: isInvoice(document.title) };
  },
};
```

Install React (the scaffold's `tsconfig.json` already sets `"jsx": "react-jsx"` for it):

```sh
npm install --save-dev react @types/react
```

If `npm run dev` is running, it says meanwhile that there is no `src/ui.tsx` to build the section
from; that is expected, and it reloads on its own once the file exists.

Then draw the section in a new file `src/ui.tsx`. `Pill` is one of PaperStack's own components,
so the section looks like the rest of the page in light and dark mode:

<!-- copied from packages/plugin-sdk/src/testing/guide/invoice-checker/src/ui.tsx -->

```tsx
// The Invoice checker's section on the document page: it runs the plugin's `invoice` call
// and says what it answered.
import { defineUI, Pill, type SectionProps } from '@octabyte-io/paperstack-plugin-sdk/ui';
import { useEffect, useState } from 'react';

function InvoiceSection({ document, call }: SectionProps) {
  const [answer, setAnswer] = useState<string>();
  useEffect(() => {
    void call('invoice', null).then((outcome) => {
      if (!outcome.ok) setAnswer(outcome.message);
      else if ((outcome.answer as { invoice: boolean }).invoice) setAnswer('Invoice');
      else setAnswer('Not an invoice');
    });
  }, [call, document.id]);
  return answer === undefined ? <p>Checking…</p> : <Pill>{answer}</Pill>;
}

export default defineUI({ sections: { invoice: InvoiceSection } });
```

Save. When `npm run dev` says "UI changed: refresh your browser.", reload the page and open your
invoice's page (click its title): its Details tab has the "Invoice checker" section.

## Test it

The tests run with only Node: no Docker and no running PaperStack. Each one starts a test
environment, a PaperStack kept in memory with your plugin installed and turned on. A test sets
things up as a person would through `ps.person`, lets the plugin handle what that caused with
`await ps.settle()`, then checks the result. Replace `src/index.test.ts` with:

<!-- copied from packages/plugin-sdk/src/testing/guide/invoice-checker/src/index.test.ts -->

```ts
// The Invoice checker's tests, as "Build your first plugin" writes them. Each one starts a test
// environment: a PaperStack kept in memory with the plugin installed and turned on.
import {
  createTestEnvironment,
  type TestEnvironment,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import plugin from './index.js';

/** Uploads a file called `name` as the Owner; its bytes don't matter here. */
const upload = (ps: TestEnvironment, name: string) =>
  ps.person.documents.upload({
    body: { file: new File(['%PDF-1.7'], name, { type: 'application/pdf' }) },
  });

/** The names of the tags on the document `id`. */
async function tagsOn(ps: TestEnvironment, id: string) {
  const document = await ps.person.documents.get({ path: { id } });
  return document.tags.map((tag) => tag.name);
}

it('tags an invoice "invoice"', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });

  const invoice = await upload(ps, 'Invoice March.pdf');
  await ps.settle();

  expect(await tagsOn(ps, invoice.id)).toEqual(['invoice']);
  expect(ps.log).toContainEqual({
    level: 'info',
    message: `Tagged document ${invoice.id} as an invoice`,
  });
});

it('leaves every other document alone', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });

  const photo = await upload(ps, 'Holiday photo.pdf');
  await ps.settle();

  expect(await tagsOn(ps, photo.id)).toEqual([]);
});
```

The example's file goes on with two more tests: one makes the tag `Invoice` first and checks the
plugin uses it (not shown here; skip it or write it the same way), and one runs the call as the
section does:

<!-- copied from packages/plugin-sdk/src/testing/guide/invoice-checker/src/index.test.ts -->

```ts
it('tells the document page whether the document is an invoice', async () => {
  await using ps = await createTestEnvironment({ plugin, manifest });
  const invoice = await upload(ps, 'Invoice March.pdf');
  const photo = await upload(ps, 'Holiday photo.pdf');

  const asked = (documentId: string) => ps.plugin.call('invoice', { documentId, as: ps.person });

  expect(await asked(invoice.id)).toEqual({ invoice: true });
  expect(await asked(photo.id)).toEqual({ invoice: false });
});
```

To test the section, draw it with Testing Library in jsdom:

```sh
npm install --save-dev jsdom @testing-library/react
```

`sectionProps()` gives a section the props PaperStack would, with the call answers you set. The
comment on the first line runs the file in jsdom. Add `src/ui.test.tsx`:

<!-- copied from packages/plugin-sdk/src/testing/guide/invoice-checker/src/ui.test.tsx -->

```tsx
// @vitest-environment jsdom
import { sectionProps } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import ui from './ui.js';

afterEach(cleanup);

it('shows Invoice when the call says so', async () => {
  const props = sectionProps({ calls: { invoice: { answer: { invoice: true } } } });
  render(<ui.sections.invoice {...props} />);
  expect(await screen.findByText('Invoice')).toBeDefined();
});

it('shows the message when the call fails', async () => {
  const failure = { code: 'plugin_unavailable', message: 'Try again' };
  const props = sectionProps({ calls: { invoice: { failure } } });
  render(<ui.sections.invoice {...props} />);
  expect(await screen.findByText('Try again')).toBeDefined();
});
```

Run the tests, and check the types of everything, tests included:

```sh
npm test
npm run typecheck
```

`npm test` runs them once; `npx vitest` keeps them running and runs them again on each save.
`npm run typecheck` prints nothing when the types are fine.

## Build it

```sh
npm run build
```

It checks the types and writes the ready-to-run plugin folder, `build/invoice-checker/`, with
`dist/index.js` (the server code) and `dist/ui.js` (the section). It prints a line such as
`Built build/invoice-checker in 1.2 s`, or the errors it found, and then writes nothing.

## Hand it over

To put the plugin on a real PaperStack, you pack `build/invoice-checker/` into one archive, the
**Plugin archive**, and give it to the admin. [Publishing](publishing.md) shows how, with the
version and license rules. The admin installs it as the Server guide's
[Plugins](../server/plugins.md) page says.

## Where to go next

- [How a plugin works](how-a-plugin-works.md): the manifest, the context, and where your code runs.
- [Events](events.md): every event, its versions, and what "at least once" means for you.
- [UI extensions](ui-extensions.md): buttons, menu items, tabs, settings sections and the rest of
  the Frost components.
- [Testing your plugin](testing.md): everything the test environment can do.
