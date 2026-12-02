# What tabs, fact lines, list actions, row-menu items and settings sections declare in the manifest, and what they get

The manifest's `ui` block gains five lists, next to `toolbar`, `actions` and `sidebar` (see "Plugin buttons are drawn by PaperStack from the manifest, and shown only to people their call lets through"): `tabs`, `metadata`, `listActions`, `rowMenu` and `settingsSections`. Every entry has a `key` that follows the job-key rules and is unique across the whole `ui` block. A `label` or `title` is plain text of at most 40 characters, and an `icon` is a Lucide name PaperStack knows. A plugin may list at most 1 tab, 3 fact lines, 2 list actions, 3 row-menu items and 1 settings section. A manifest that breaks any rule here makes the plugin "Can't be read" (ADR 0069), with a message naming the problem, such as "Auto-tag asks for 4 row-menu items; at most 3 are allowed".

## Each point

- **`tabs`** (`document.tabs`, a plugin section): `key`, `title`, and an optional `read` call for its data. The UI file exports the tab's component under its key. The tab's title shows at once, cut with "…" when long. The plugin's UI file loads only when someone opens the tab. The component gets the same props as a details-panel section: `document`, `person`, `can`, `call`, `api`, `refresh`, `plugin` (see "A sandboxed section talks to our page over a private bridge, and every section gets an API client sent through our page").
- **`metadata`** (`document.metadata`, a **plugin fact**): `key`, `label` and `call`, which must be a `read` call. PaperStack draws the line in the Facts card, and the plugin ships no code for it. The call gets the document id as every call does, and answers an object from line keys to text or `null`. When several lines name one call, it is asked once. It is asked each time the details panel opens for a document, and again after any change. While it is waiting the value shows "…". `null` hides the line. A failed or timed-out call shows "—", and hovering says "Auto-tag couldn't answer". A value is one line of plain text, at most 200 characters, with no links.
- **`listActions`** (`document.list.actions`): `key`, `label`, `icon`, `job`, an optional `confirm`, and `needs`. `job` must be in the manifest's `jobs`. `needs` is one PaperStack action and defaults to `documents.edit`. A job has no action of its own, so `needs` is what decides who sees the button. There is no fixed `input`: the job gets only the selected document ids. A plugin that wants two modes lists two jobs.
- **`rowMenu`** (`document.context-menu`): exactly a `document.actions` item, with `key`, `label`, `icon`, `call` (`read` or `change`) and an optional `confirm`. A click runs the call with the row's one document id, just as from the details panel, so one call can serve both. Slow work starts a job from inside the call (ADR 0086). A row-menu item never starts a job directly.
- **`settingsSections`** (`settings.sections`, a plugin section): `key` and `title`. The UI file exports the component under its key. It gets `person`, `can`, `call`, `api`, `refresh` and `plugin`, and no `document`, because the page is about no one document. It runs only settings calls (`where: "settings"`) and never saves plugin settings (see "A plugin's settings section runs settings calls for Owner and Admins and never saves plugin settings").

`file` is required as soon as the plugin has a tab, a sidebar section or a settings section. A named call must exist in `calls`, and it must be a `read` call for tabs and fact lines.

## What a plugin is told

A plugin's screen code learns who is looking only through `person` (which includes the role) and `can(action)`. It gets no theme prop. Native plugin screens use the shared Frost components and the app's colour tokens, so light and dark mode follow on their own. A sandboxed frame is told the theme over the message bridge.

## For a plugin that isn't official

Fact lines, list actions and row-menu items work the same for every plugin. PaperStack draws them from the manifest, and the plugin's code behind them runs only on the server (a `read` call, a job, a call), so there is nothing to sandbox. They carry the same plugin icon and no "sandboxed" mark.

A tab and a settings section are drawn by the plugin. For a plugin that isn't official, each one gets its own sandboxed frame, just like a details-panel section (see "A sandboxed plugin screen is one page per plugin, served by the api under the plugin's UI address"). All three load the same per-plugin page, and the part after `#` names the section. Each sits in the "Not official · sandboxed" card.

- **A tab's frame** fills the tab's area in the details panel and scrolls inside with a thin scrollbar. The 40 to 640 px `resize` range doesn't apply to it. The frame is closed when the person picks another tab and opened fresh when they come back, as native tab contents start afresh. When the person moves to another document while the tab shows, the frame stays and gets the new document as updated props.
- **A settings section's frame** gets `person`, `can`, `plugin`, `api` and `refresh`, plus the theme, and no `document`. Its bridge `call` runs only that plugin's settings calls, with no document id, and a document call is refused. After each save of the generated form, our page tells it to draw again. Its height follows the usual 40 to 640 px range, as it sits in the plugin's floating panel under the form.
- **Loading, frozen and crashed** look as in any frame (skeleton, "Still loading…", Wait / Reload, one silent restart, then a Reload card). They fill a tab and stay inside a settings section's box, and the generated form stays usable.
- **Turned off or updated.** As with any frame, nothing is pushed live. When the next call is refused or the re-read on focus no longer lists the plugin, a tab's body shows "Auto-tag was turned off". Its label stays until the person picks another tab, so the panel never jumps under their pointer. A settings section shows its usual grey line ("Auto-tag's own settings show here once it's on and running"). A new UI fingerprint reloads just that frame in place.
- A plugin stuck in a loop can hang the whole Settings page on some browsers. Its frame loads only when someone opens that plugin's panel, so after reloading, an admin can still turn it off from the plugin's row menu in the plugins list. The README's plugin section says so.

## Considered Options

- **A fact line as a plugin section**, as "Plugin screens come from the SDK's `/ui` entry..." first listed it: plugin code would run for one line of text, it would need a sandboxed frame later, and the line could break the Frost look.
- **A fact line's value read from the plugin's data**: plugin data is private to each plugin and shaped differently by each, so PaperStack can't read it the same way for all.
- **One call per fact line**: up to three requests per plugin each time the panel opens.
- **A fixed `input` on list actions**, as plugin commands have: two jobs do the same with one less rule.
- **Row-menu items that start a job**: they would lose the answer message, the server check per document and the sharing with the details panel's item.
- **A `theme` prop**: it would invite plugins to pick their own colours.
- **`ui.settings`**: easily mixed up with the manifest's top-level `settings`, the generated form.
- **One shared frame per plugin, moved between places**: a tab and a settings section live on different screens, so it would buy nothing.
- **A tab frame sized by `resize` within 40 to 640 px**: empty space under a short tab, or a box cut off inside a tall panel, and two scrollbars.
- **Keeping a tab's frame alive, hidden, while another tab shows**: memory spent on a screen no one sees, and unlike native tabs.

## Amendment: tabs draw on the document page, and a settings section on the plugin page

A plugin's tab now shows among the document page's tabs, not in the details panel, and its settings section on the plugin page's Settings tab, under the generated form, not in the plugin's floating panel (see "A document's and a plugin's full details live on their own page, and the details panel is a quick look"). So where this record says "details panel" for a tab's frame, read the document page's tab area, and where it says the plugin's floating panel for a settings section's frame, read the plugin page. Fact lines are asked for each time the document page or the details panel shows a document, and show in both. A plugin stuck in a loop can still be turned off from its row menu in the plugins list, since its settings section's frame loads only on the plugin page's Settings tab.
