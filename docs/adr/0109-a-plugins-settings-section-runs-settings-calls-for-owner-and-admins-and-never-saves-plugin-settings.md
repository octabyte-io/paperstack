# A plugin's settings section runs settings calls for Owner and Admins and never saves plugin settings

A plugin's settings section (`settings.sections`, see "What tabs, fact lines, list actions, row-menu items and settings sections declare in the manifest, and what they get") sits on the plugin's page under Settings → Plugins, below the generated settings form. It may read, and it may run change calls that touch only the plugin's own data, such as "Clear auto-tag history". It never writes plugin settings: only the generated form does that, so a plugin still only reads its settings and only people change them.

## Settings calls

Each entry in the manifest's `calls` says where it runs with `where`: `"document"` (the default, as before) or `"settings"`. A settings call:

- gets no document id. Everything else is as for any plugin call (ADR 0086): the person as plain facts, an input of at most 64 KB, an answer of at most 64 KB, 10 seconds, one try, the same endpoint and error codes.
- runs only from its plugin's settings section. A document call runs only with a document, so plugin code never has to guess whether there is one. A tab, fact line, row-menu item or details-panel entry may name only document calls, and a settings section only settings calls. Anything else makes the plugin "Can't be read".
- is checked in the api against `plugins.manage` (Owner and Admins) in place of the document check. The other checks stay: installed, on, not held off and not waiting for settings, and a signed-in web session only.

## On the page

- The section's buttons sit inside its own box and act at once. They never join the form's sticky "Discard / Save changes" bar. The bar never presses anything in the box, and pressing a button in the box leaves the form's unsaved changes alone.
- The section sees only saved settings, read on the server by its calls. It gets no setting values as props, so secrets never reach screen code. After each form save it is drawn again (`refresh`). It does not see unsaved form values.
- When the plugin is off, held off (including "Needs settings" and "Needs <plugin>"), can't be read or its folder is missing, the section doesn't load. One grey line takes its place: "Auto-tag's own settings show here once it's on and running". If its UI file or a read call fails while the plugin runs, the box shows the usual "Couldn't load". The generated form stays usable in every state.
- A plugin has at most one settings section (ADR 0107).

## Audit log

A change call from the section writes the usual `plugin.call_run` entry with the person as doer and no document ("Omar Ali ran Clear history of Auto-tag"). A read call writes nothing. What the plugin then changes is logged under the plugin (ADR 0076). `plugin.settings_changed` stays only for the generated form.

## Considered Options

- **Show only**: nothing could be kept, so a plugin couldn't offer "clear history" or a list it keeps itself.
- **Letting the section save plugin settings**: there would be a second way to change a setting behind the form, and it would break "a plugin only reads its settings".
- **One Save for the form and the section**: it would need all or nothing across PaperStack's form and the plugin's own code, which the section can't promise.
- **Passing unsaved form values to the section for a live preview**: it would wire two separate parts of the page together and risk handing out secrets. It can be added later without breaking anything.
- **A call with an optional document id and no `where`**: a Member could reach settings-page code by leaving the id out, and every call would have to handle both cases.

## Amendment: the settings section sits on the plugin page's Settings tab

"The plugin's page under Settings → Plugins" is now the plugin page at `/settings/plugins/<name>`, and the section sits on its Settings tab below the generated settings form (see "A document's and a plugin's full details live on their own page, and the details panel is a quick look"). A tab, fact line, row-menu item or document page entry may name only document calls. Everything else above is unchanged.
