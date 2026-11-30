import { actions, pluginIcons } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { z } from 'zod';

/** The kind of a plugin call: the document level a person needs for it, View or Edit. */
const PluginCallKind = z
  .enum(['read', 'change'])
  .describe('The kind of the call it runs: `read` needs View on the document, `change` Edit.');

/** A toolbar button or actions-menu item, which the web app draws itself (ADR 0101). */
const PluginUIButton = z
  .object({
    key: z.string().describe('The entry’s key, fixed in the plugin.'),
    label: z.string().describe('The button’s words; its tooltip and name when drawn as an icon.'),
    icon: z.enum(pluginIcons).describe('The Lucide icon it shows, by its Lucide name.'),
    call: z.string().describe('The key of the plugin call a click runs (`runPluginCall`).'),
    kind: PluginCallKind,
    confirm: z
      .string()
      .nullable()
      .describe('The question asked before the call runs; `null` when it runs at once.'),
  })
  .meta({ id: 'PluginUIButton' });

/** A plugin section: a component of the plugin's UI file, drawn under a heading. */
const PluginUISection = z
  .object({
    key: z.string().describe('The section’s key, its component’s name in the UI file.'),
    title: z.string().describe('The section’s heading.'),
    call: z
      .string()
      .nullable()
      .describe('The key of the read call it gets its data from; `null` when none.'),
    kind: z.literal('read').describe('A section only reads: it needs View on the document.'),
  })
  .meta({ id: 'PluginUISection' });

/** A plugin fact: one line of the Facts card, which the web app draws from a read call's answer. */
const PluginUIFact = z
  .object({
    key: z.string().describe('The line’s key, under which the call answers its text.'),
    label: z.string().describe('The words before the line’s value.'),
    call: z.string().describe('The key of the read call answering the plugin’s lines, by key.'),
    kind: z.literal('read').describe('A fact line only reads: it needs View on the document.'),
  })
  .meta({ id: 'PluginUIFact' });

/** A plugin list action: a selection-bar button starting one of the plugin's jobs. */
const PluginUIListAction = z
  .object({
    key: z.string().describe('The entry’s key, fixed in the plugin.'),
    label: z.string().describe('The button’s words.'),
    icon: z.enum(pluginIcons).describe('The Lucide icon it shows, by its Lucide name.'),
    job: z.string().describe('The key of the plugin’s job it starts on the selected documents.'),
    needs: z
      .enum(actions)
      .describe(
        'The action a person must hold to start it, which also sets the level each selected document must give them: View for `documents.view`, Download for `documents.download`, Delete for `documents.delete`, Edit for any other.',
      ),
    confirm: z
      .string()
      .nullable()
      .describe('The question asked before it starts; `null` when it starts at once.'),
  })
  .meta({ id: 'PluginUIListAction' });

/**
 * What one plugin adds to the documents list and the document page for the person asking. Each
 * list keeps the manifest's order; the web app orders plugins by `displayName`, then `name`.
 */
const PluginUI = z
  .object({
    name: z.string().describe('The plugin’s fixed name.'),
    displayName: z.string(),
    version: z.string().describe('The version its folder holds.'),
    file: z
      .string()
      .nullable()
      .describe(
        'The address of its UI file (`getPluginUIFile`), carrying a fingerprint of its content, so it may be cached for good; `null` when it has none.',
      ),
    css: z
      .string()
      .nullable()
      .describe(
        'The address of its CSS file, added to the page before its UI shows; `null` when it has none.',
      ),
    frame: z
      .string()
      .nullable()
      .describe(
        'For a plugin that isn’t official, the address of its frame page (`getPluginFramePage`), which its sections and tab show in, sandboxed, in place of `file` and `css`; it carries a fingerprint, so it may be cached for good. `null` for an official plugin, or one with no UI file.',
      ),
    toolbar: z
      .array(PluginUIButton)
      .describe('The button in the details panel’s header and the viewer’s top bar.'),
    actions: z.array(PluginUIButton).describe('The items in the details panel’s ⋯ menu.'),
    sections: z.array(PluginUISection).describe('The section in the details panel, under Tags.'),
    tabs: z
      .array(PluginUISection)
      .describe('The tab in the details panel, after Details and Versions.'),
    facts: z
      .array(PluginUIFact)
      .describe('The lines at the end of the details panel’s Facts card, under "From plugins".'),
    listActions: z
      .array(PluginUIListAction)
      .describe('The buttons in the documents list’s selection bar.'),
    rowMenu: z
      .array(PluginUIButton)
      .describe(
        'The items in the menu of each row of the documents list, under the plugin’s name.',
      ),
  })
  .meta({ id: 'PluginUI' });

/** The plugins whose entries the document page shows to the person asking, by name. */
export const PluginUIList = z.object({ plugins: z.array(PluginUI) }).meta({ id: 'PluginUIList' });
export type PluginUIList = z.infer<typeof PluginUIList>;
