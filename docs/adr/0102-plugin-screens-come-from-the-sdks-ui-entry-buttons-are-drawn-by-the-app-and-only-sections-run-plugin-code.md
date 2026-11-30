# Plugin screens come from the SDK's `/ui` entry: buttons are drawn by the app, and only sections run plugin code

The spec's `ui-sdk` is not a package of its own. It is the `/ui` entry of the one public SDK, `import { defineUI, Button } from '@octabyte-io/paperstack-plugin-sdk/ui'`, the same way the test utilities became its `/testing` entry (see "One public plugin SDK, and the plugin runtime stays inside the api" and "The plugin test utilities ship inside the SDK and work with any test runner"). Its code lives in `packages/plugin-sdk/src/ui`, and React is an optional peer dependency, so a plugin with no screens never needs it. The web app's side (the registry that knows each extension point, loads plugin UI files and draws them) stays private in `apps/web`, as the plugin runtime stays private in the api.

## Kinds of extension point

- **Button points** (`document.toolbar`, `document.actions`, later `document.list.actions`) need no plugin UI code. PaperStack draws the button or menu item from the manifest, in the Frost look, and a click runs the plugin call it names (see "Plugin buttons are drawn by PaperStack from the manifest, and shown only to people their call lets through"). The web app shows it running, then a toast with the call's message or its readable failure. A button-only plugin ships no UI file. Letting a button open the plugin's own dialog can be added later without breaking anything.
- **Section points** (`document.sidebar`, later `document.tabs`, `settings.sections`) run the plugin's own code: a **plugin section**.
- **Fact points** (later `document.metadata`) need no plugin UI code either. PaperStack draws each line in the Facts card and asks one of the plugin's read calls for its text (see "What tabs, fact lines, list actions, row-menu items and settings sections declare in the manifest, and what they get").

The SDK keeps a fixed list of point names, each of one of these kinds, so a new point brings no new rules. A new point only adds a name (a new list under the manifest's `ui`), and a point's props only gain fields. The manifest's one `paperstack` range is the gate: a manifest naming a point its PaperStack doesn't know has an unknown field and makes the plugin "Can't be read"; its button is never quietly dropped.

## What a UI file exports and a section gets

A UI file's default export is `defineUI({ sections: { reason: ReasonSection } })`, each component under the `key` the manifest gives its section. `defineUI` only returns the object it is given, like `definePlugin`, and nothing runs when the file loads. A key the manifest names but the file lacks makes only that section show "Couldn't show this part".

A section is a React component given one props object: `document` (a read-only snapshot of what the page shows: id, name, file type, folder id, tag ids), `person` (id, name, role, the same facts a plugin call gets, plus the page's `language`), `can(action)` (whether the person's role holds one PaperStack action), `call(name, input)` (runs one of this plugin's calls and gives back its answer or a typed failure), `refresh()` (reads the document page again) and `plugin` (name and version) and `api` (the typed API client, whose every request our page sends as the person looking, narrowed by the plugin; see "A sandboxed section talks to our page over a private bridge, and every section gets an API client sent through our page"). Within a major version a prop is only added, never renamed or removed. Sandboxed sections get these same props over the message bridge, so a section works the same whether it shows natively or sandboxed.

## Shared Frost components

A plugin may use a short promised list from the `/ui` entry: Button, IconButton, TextButton, Pill, Facts, ListRow, LabelledSection, Alert, Status, ProgressBar, InlineConfirm, ConfirmDialog, Avatar, and a `toast()` function. The published SDK carries these components, so types and tests work offline; in the page, the build setting that already maps React to the shared object (see "Trusted plugin UI is a prebuilt file in the plugin folder, served by the api and handed the app's React") maps this entry to the web app's own copy too. The list is covered by the `paperstack` range: adding a component is safe, removing or changing one breaks plugins. In a sandboxed frame the same components are drawn from a stylesheet made for the frame, and `ConfirmDialog` shows as a box inside the frame (see "A sandboxed plugin screen is one page per plugin, served by the api under the plugin's UI address").

## When plugin UI code fails

- A plugin's UI file is loaded only when a page shows one of its sections, and the core page never waits for it; the section shows a quiet placeholder meanwhile.
- A file that fails to load, or hasn't loaded after 10 seconds, turns its sections into a small "Couldn't load" note; the rest of the page keeps working.
- Each section has its own error catcher. One that throws while drawing becomes "Couldn't show this part" with "Try again", and the error goes to the browser console under the plugin's name.
- Buttons and menu items never depend on the UI file.
- Native code shares the page, so an endless loop in an official plugin can freeze the tab. Only PaperStack's own official plugins run natively, so that is our bug to fix, not something guarded against.

## Considered Options

- **A second public package** (`@octabyte-io/paperstack-ui-sdk`, as the spec lists): a second version to keep in step, against "one package a plugin author uses".
- **A private workspace package only**: authors outside the repo would have no types or components to build with.
- **`registerExtension(...)` as the spec shows**: code that runs at load time and can register anything, while the manifest is already the one list of what shows.
- **A direct API client in the section, with the person's whole session**: native code would act as the whole person; the `api` prop that came later always goes through our page, narrowed by the plugin.
- **All of `@paperstack/ui`**: every component, including page-frame parts like the app shell, would become a public promise.
