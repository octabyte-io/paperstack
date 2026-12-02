# UI extensions

A plugin can add to PaperStack's pages at fixed places, each an **Extension point**: a button in
the header of a document's page and details panel (also shown, labelled, in the viewer's top bar),
items in their ⋯ menu, a section on the document page under Tags, a tab on the document page, lines
in the Facts card of the document page and the details panel, buttons in the documents list's
selection bar, items in each row's menu of the documents list, and
a section on the plugin's own page under Settings → Plugins. PaperStack draws the buttons, menu
items and fact lines itself, from the manifest alone, so a plugin with only buttons ships no
browser code. A section or a tab is the plugin's own React component, from its **plugin UI file**.

Each button and menu item runs one [plugin call](how-a-plugin-works.md#plugin-calls), and a section
may read through one: who sees an entry always follows its call, so an entry has no "who sees it"
field of its own.

> Every plugin's buttons and ⋯ menu items show: PaperStack draws them from the manifest. Every
> plugin's sections show too: an official plugin's (one PaperStack ships, byte for byte as built)
> inside PaperStack's page, every other plugin's in a sandboxed frame (see
> [Native or sandboxed](#native-or-sandboxed)). You write a section the same way for both.

## Extension points

The manifest's `ui` block lists the entries at each extension point:

| Point                   | Manifest list         | At most | What it is                                                                           |
| ----------------------- | --------------------- | ------- | ------------------------------------------------------------------------------------ |
| `document.toolbar`      | `ui.toolbar`          | 1       | A button in the document page's and details panel's header, and the viewer's top bar |
| `document.actions`      | `ui.actions`          | 5       | An item in the document page's and details panel's ⋯ menu, under your plugin's name  |
| `document.sections`     | `ui.sections`         | 1       | A section on the document page's Details tab under Tags, titled with its `title`     |
| `document.tabs`         | `ui.tabs`             | 1       | A tab on the document page under "More", after its own tabs, drawn by your component |
| `document.facts`        | `ui.facts`            | 3       | A line at the end of the Facts card on the page and the panel, from one `read` call  |
| `document.list.actions` | `ui.listActions`      | 2       | A button in the documents list's selection bar, starting one of your jobs            |
| `document.row-menu`     | `ui.rowMenu`          | 3       | An item in the menu of each row of the documents list, under your plugin's name      |
| `settings.sections`     | `ui.settingsSections` | 1       | A section on your plugin's page under Settings → Plugins, below its settings form    |

```json
"ui": {
  "file": "dist/ui.js",
  "toolbar": [{ "key": "retag", "label": "Re-tag", "icon": "wand-sparkles", "call": "retag" }],
  "actions": [{ "key": "retag-menu", "label": "Re-tag", "icon": "wand-sparkles", "call": "retag" }],
  "sections": [{ "key": "reason", "title": "Auto-tag", "call": "reason" }]
}
```

- A toolbar button or menu item has a `key`, a `label` (at most 40 characters, also its tooltip),
  an `icon` (a Lucide icon name from the list PaperStack knows: `pluginIcons` from `/manifest`) and
  the `call` it runs, of either kind. An optional `confirm` (at most 300 characters) is asked
  before the call runs.
- A section has a `key` (the name its component is exported under), a `title` (at most 40
  characters) and may name the `read` call it gets its data from (never a `change` call).
- A tab has a `key` (the name its component is exported under), a `title` (at most 40 characters)
  and may name the `read` call it gets its data from.
- A fact line has a `key`, a `label` (at most 40 characters) and the `read` call answering it.
  Lines naming the same call share one answer: an object from line keys to text, or `null` to
  hide a line.
- A list action has a `key`, a `label`, an `icon`, the `job` it starts (one of your `jobs`), an
  optional `confirm` and `needs`, the one PaperStack action a person must hold to see and start it
  (`documents.edit` when left out). The job gets the selected document ids as its items and no
  input, so two modes are two jobs.
- A row-menu item is exactly a ⋯ menu item: `key`, `label`, `icon`, the `call` it runs on the
  row's one document, and an optional `confirm`.
- A settings section has a `key`, a `title` and may name the `read` settings call it gets its data
  from. It is shown to the Owner and Admins only.
- Keys follow the job-key rules and are unique across the whole `ui` block.
- `file` is the plugin UI file, needed as soon as there is a document section, a tab or a settings
  section (facts, list actions and row-menu items are drawn by PaperStack); `css` is an optional
  CSS file.
  Both are paths inside the plugin's folder. A file that is missing, empty, not UTF-8, over 2 MB or
  outside the folder makes the plugin "Can't be read".
- Any mistake (too many entries, an unknown field, icon, point, job or call, a key used twice, a
  label over 40 characters, or a call of the wrong kind or `where`) makes the plugin "Can't be
  read" with the problem listed, such as "Auto-tag asks for 4 row-menu items; at most 3 are
  allowed". Extra entries are never dropped quietly.

No entry shows on a document in the Trash, on a limited document or in a limited folder, nor to a
person who can't run its call. While a button's call runs it shows a spinner; after a `change` call
the page reads the document again. A plugin turned off loses its entries the next time a page opens
or a tab gets focus back, and at once when a click finds it off.

## The settings section

PaperStack draws a plugin's settings as a form on its page under Settings → Plugins, from the
manifest's `settings` (see [Settings](how-a-plugin-works.md#settings)). Below that form, a plugin
may add one section of its own, such as a count of what it has done or a button to clear its
history. Only the Owner and Admins see it. It runs on no document, so it may run only the plugin's
**settings calls** (`"where": "settings"`), and a settings call never saves the plugin's settings:
only the form does. Its component goes under `settingsSections` in `defineUI` (below).

## List actions

A list action is a button in the documents list's selection bar, such as "Tag these". It runs no
call: it starts one of the plugin's [jobs](how-a-plugin-works.md#jobs), whose items are the
selected documents' ids, at most 1,000, in their order. Who sees it follows its `needs`. The
person who started it sees how the run goes from the page they started it on, and the run shows
on the plugin's page like any other. Test one with `ps.plugin.startListAction` (see
[Testing your plugin](testing.md#commands-and-jobs)).

## Sections and `defineUI`

The plugin UI file's default export says which component draws each section, by the section's
`key`:

<!-- not a copy: the shape of a section; the guide plugins’ sections are tested in their ui.test.tsx -->

```tsx
// src/ui.tsx
import { defineUI, Pill, type SectionProps } from '@octabyte-io/paperstack-plugin-sdk/ui';
import { useEffect, useState } from 'react';

function ReasonSection({ document, call }: SectionProps) {
  const [reason, setReason] = useState<string>();
  useEffect(() => {
    void call('reason', null).then((outcome) => {
      setReason(outcome.ok ? JSON.stringify(outcome.answer) : outcome.message);
    });
  }, [call, document.id]);
  return reason === undefined ? <p>Checking…</p> : <Pill>{reason}</Pill>;
}

export default defineUI({ sections: { reason: ReasonSection } });
```

A tab's component goes under `tabs` and a settings section's under `settingsSections`, each by its
`key`, beside `sections`:

<!-- not a copy: the shape of defineUI with every kind of section -->

```tsx
export default defineUI({
  sections: { reason: ReasonSection },
  tabs: { history: HistoryTab },
  settingsSections: { rules: RulesSection },
});
```

A tab gets the section props below; a settings section gets them without `document`
(`SettingsSectionProps`).

`defineUI` returns what it is given and runs nothing while the file loads. PaperStack loads the
file only when one of its sections shows, and never makes the rest of the page wait for it: a quiet
placeholder shows meanwhile, "Couldn't load" if the file fails or takes over 10 seconds, and
"Couldn't show this part" with "Try again" if your component throws or the file has no component
for the key. Your buttons work either way.

Draw with React and the Frost components only: Tailwind classes of your own don't exist in the
page. For extra styling, add a `ui.css` file and build it on the app's colour variables (such as
`var(--ink-2)`, `var(--ink-3)`) so light and dark mode follow.

## Section props

| Prop                | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `document`          | A read-only snapshot: `id`, `title`, `extension` (such as `pdf`), `folderId` (`null` at the top) and `tagIds`                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `person`            | The person looking: `id`, `name`, `role` and `language` (the page's, such as `de-DE`, for showing numbers and text in it)                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `can(action)`       | Whether the person's role holds a PaperStack action, such as `documents.edit`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `call(name, input)` | Runs one of your calls on the document as the person: `{ ok: true, answer }`, or `{ ok: false, code, message }` with the api's code and a readable message                                                                                                                                                                                                                                                                                                                                                                                                          |
| `api`               | The same typed api-client your server code gets as `ctx.api`, but as the person looking: never more than the person and never more than your plugin's scopes and sight, with no token in the page. A refusal throws `PaperStackError` with the api's code (`plugin_not_enabled`: your plugin was turned off); a request PaperStack's page didn't send, that got no answer in 30 seconds, or that was waiting when your plugin was turned off, throws `PaperStackConnectionError` whose `cause.code` is `too_busy`, `request_too_large`, `timed_out` or `turned_off` |
| `refresh()`         | Reads the document page again, such as after a call changed the document                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `plugin`            | Your plugin's `name` and `version`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Within a major version props are only ever added, never renamed or removed.

A UI file carries no copy of the api-client, so tell an `api` refusal by its `name`
(`PaperStackError`) and its `status` or `code`, not with `instanceof`:

<!-- not a copy: the shape of telling a refusal apart in a UI file -->

```tsx
api.documents.getText({ path: { id: document.id } }).catch((error: unknown) => {
  if (error instanceof Error && error.name === 'PaperStackError' && 'status' in error) {
    // A document your plugin may not see (limited, or in a limited folder) answers 404.
  }
});
```

## Native or sandboxed

PaperStack alone decides how a section shows; there is no manifest field for it. An official
plugin's sections draw **natively**, inside PaperStack's page. Every other plugin's (a community
plugin, your own, an edited copy of an official one) draw **sandboxed**: each section in a
locked-down frame of its own, fed the same props over a private message bridge. The same
`defineUI` file works both ways, unchanged, so write it once and test it with `sectionProps()`.

A sandboxed frame has **no network at all**: no `fetch`, and no image, script, stylesheet or font
from any server, PaperStack's included. It reads PaperStack only through `api` and your calls
through `call()`, both sent by PaperStack's page as the person looking; data from outside
PaperStack comes through your plugin's calls, whose server code may reach it. It can't read the
page around it, the person's cookie or storage, move the page, open pop-ups or download files.
Forms work (Enter submits) but never send anything anywhere: handle their `submit` event.

Its limits:

- A request (a `call()`'s input, an `api` request's body) is at most 64 KB; one over that is
  refused as `request_too_large`. Answers have no cap.
- At most 20 `call()` and `api` requests wait at once; one more is refused as `too_busy`.
- A request with no answer in 30 seconds fails as `timed_out`; when your plugin is turned off,
  every waiting request fails at once as `turned_off`, and the section goes.
- `toast()` shows as PaperStack's own note, at most 3 per 10 seconds; the rest are dropped.
- `copyText()` copies at most 64 KB of text (the request cap): PaperStack's page writes it to the
  clipboard, as the frame itself has no clipboard rights. Each copy counts as one of those 3
  toasts per 10 seconds, as it shows "Copied"; one over that copies nothing.
- The frame is as tall as its content, from 40 px to 640 px (on a phone at most 60% of the
  visible height, never below 160 px); past that it scrolls inside with a thin scrollbar.
  Make the section work from 272 px wide: wider content scrolls sideways inside its own box.
- `person.language` (such as `de-DE`) is the page's language: write numbers and dates with it,
  such as `new Intl.NumberFormat(person.language)`.

Inside the frame PaperStack promises a stylesheet of its own: the app's colour variables for
light and dark (the frame follows the page's theme without reloading), base text styles, thin
scrollbars and the styles the Frost components below use. The app's other classes are not there;
add a `ui.css` for the rest. `ConfirmDialog` shows as a confirm box inside your section's frame,
laid out like `InlineConfirm`, never as a pop-up over the page. A section that hangs, crashes or
won't load breaks only its own box: PaperStack greys it out with Wait and Reload, restarts it
once quietly, then shows that it stopped working. A real endless loop can still hang the whole
page on some browsers, so keep long work in your plugin's server code.

The example "Word count" plugin (`plugins/word-count` in PaperStack's repo) is a sandboxed
section from start to end: it reads the document's file text with `api` and counts its words in
the frame.

## Frost components

The `/ui` entry promises these components, PaperStack's own, so a section looks like the rest of
the page in light and dark mode: `Button`, `IconButton`, `TextButton`, `Pill`, `Facts` (with
`Fact`), `ListRow`, `LabelledSection`, `Alert`, `Status` (with `StatusList`), `ProgressBar`,
`InlineConfirm`, `ConfirmDialog`, `Avatar`, `toast()` for a short note at the bottom of the
screen, and `copyText()`, which puts text on the clipboard and shows "Copied" ("Couldn't copy" when
the browser refuses), so a section offers Copy without ever getting the clipboard itself. In the page they are PaperStack's live copies; the published package carries real copies
too, so types and tests work offline. Adding to the list is safe; removing from it would break
plugins, so it only happens with a new `paperstack` range.

## Building

`paperstack build` (the scaffold's `npm run build`) builds the server code and, when there is a
`src/ui.tsx`, the plugin UI file `dist/ui.js` together, so tests, `paperstack dev` and the folder
an admin copies always hold both alike. Set `"ui": { "file": "dist/ui.js" }` in the manifest.
Install React for your editor, the type check and your tests with
`npm install --save-dev react @types/react`; the scaffold's `tsconfig.json` already sets
`"jsx": "react-jsx"`.

A page holds only one React, so the UI file never carries its own: its `react`,
`react/jsx-runtime` and `@octabyte-io/paperstack-plugin-sdk/ui` imports become reads from the copies
PaperStack's page shares. `paperstack build` does this for you, so build the UI file with it rather
than with a bundler of your own.

## Trying it out

PaperStack reads a plugin's folder, its UI file included, only when the api and the worker start,
and the web page picks up a new UI file on its next full load. So the loop is always: rebuild, then
restart the api and the worker, then reload the page.

- In a scaffolded plugin, `npm run dev` (`paperstack dev`) does it for you: it runs a local
  PaperStack with your plugin installed and on, rebuilds on every save, restarts the api and the
  worker when they need it, and says "UI changed: refresh your browser." when your UI file changed.
- Working in the PaperStack repo itself, `pnpm dev` runs the api and the worker on the repo's
  `plugins` folder and treats the copy of an official plugin you are editing as official (any
  other plugin's sections show sandboxed): run the plugin's `build`, then restart `pnpm dev`.
- On a running PaperStack, replace the plugin's folder, then `docker compose restart api worker`.
