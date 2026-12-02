// The manifest's `ui` block (ADR 0101, ADR 0107): the plugin's entries at each extension point of
// the document page, the documents list and its own settings page, as a Zod schema the manifest
// check reads it with and the published JSON Schema is made from. PaperStack draws buttons, menu
// items and fact lines itself; only a section (a section or a tab on the document page, or a settings
// section) is plugin code, a component the plugin's UI file exports under the section's key. Who sees an entry
// always follows its call (or a list action's `needs`): an entry has no "who sees it" field.
import { z } from 'zod';

import { type Action, actions as paperStackActions } from '../roles.js';
import { entryAt, key, mustBe, textOf } from './list-entries.js';

/**
 * The extension points, by name: the `ui` list each is written in, its kind (a button PaperStack
 * draws, a fact line PaperStack draws from a read call, or a section of plugin code) and how many
 * entries it takes. Later versions only add names.
 */
export const extensionPoints = {
  'document.toolbar': { list: 'toolbar', kind: 'button', most: 1 },
  'document.actions': { list: 'actions', kind: 'button', most: 5 },
  'document.sections': { list: 'sections', kind: 'section', most: 1 },
  'document.tabs': { list: 'tabs', kind: 'section', most: 1 },
  'document.facts': { list: 'facts', kind: 'fact', most: 3 },
  'document.list.actions': { list: 'listActions', kind: 'button', most: 2 },
  'document.row-menu': { list: 'rowMenu', kind: 'button', most: 3 },
  'settings.sections': { list: 'settingsSections', kind: 'section', most: 1 },
} as const;

/** The name of an extension point. */
export type ExtensionPoint = keyof typeof extensionPoints;

type UIList = (typeof extensionPoints)[ExtensionPoint]['list'];

/**
 * The Lucide icons PaperStack knows, by their Lucide names, one of which each button names. Adding
 * to the list is safe; removing one breaks plugins.
 */
export const pluginIcons = [
  'archive',
  'bell',
  'bookmark',
  'bot',
  'calendar',
  'check',
  'circle-check',
  'clock',
  'copy',
  'download',
  'external-link',
  'eye',
  'file-search',
  'file-text',
  'flag',
  'folder-input',
  'hand',
  'image',
  'info',
  'languages',
  'link',
  'list-checks',
  'lock',
  'mail',
  'message-square',
  'pen-line',
  'play',
  'printer',
  'refresh-cw',
  'rotate-cw',
  'scan-text',
  'search',
  'send',
  'share-2',
  'shield-check',
  'signature',
  'sparkles',
  'stamp',
  'star',
  'tag',
  'tags',
  'upload',
  'wand-sparkles',
  'zap',
] as const;

/** One of the icons PaperStack knows. */
export type PluginIcon = (typeof pluginIcons)[number];

const callKey = z
  .string({ error: mustBe('call', 'text') })
  .describe('The key of the plugin’s call it runs, from the manifest’s calls.');

const label = textOf('label', 40).describe(
  'The button’s words, its tooltip as an icon, at most 40 characters.',
);

const icon = z
  .enum(pluginIcons, { error: '"icon" must be one of the icons PaperStack knows, such as tag' })
  .describe('The Lucide icon the button shows, by its Lucide name.');

const confirm = textOf('confirm', 300)
  .describe('The question asked before it runs; none when left out.')
  .optional();

export const buttonSchema = z.strictObject({
  key: key('entry'),
  label,
  icon,
  call: callKey,
  confirm,
});

/**
 * A toolbar button, actions-menu item or row-menu item, which PaperStack draws and which runs one
 * call.
 */
export interface PluginButton {
  key: string;
  /** Its words, at most 40 characters. */
  label: string;
  icon: PluginIcon;
  /** The key of the call it runs. */
  call: string;
  /** The question asked before it runs; none when left out. */
  confirm?: string | undefined;
}

export const sectionSchema = z.strictObject({
  key: key('section').describe(
    'The section’s key, the name its component is exported under in the UI file.',
  ),
  title: textOf('title', 40).describe('The section’s heading, at most 40 characters.'),
  call: callKey
    .describe('The key of the read call the section gets its data from, if any.')
    .optional(),
});

/** A plugin section (on the document page, a tab there or a settings section): a component of the UI file. */
export interface PluginSection {
  /** The name its component is exported under in the UI file. */
  key: string;
  /** Its heading, at most 40 characters. */
  title: string;
  /** The key of the read call it gets its data from, if any. */
  call?: string | undefined;
}

export const factSchema = z.strictObject({
  key: key('fact line'),
  label: textOf('label', 40).describe(
    'The words before the line’s value in the Facts card, at most 40 characters.',
  ),
  call: callKey.describe(
    'The key of the read call answering the fact lines’ texts, by line key, or null to hide one.',
  ),
});

/** A plugin fact: one line PaperStack draws in the Facts card from one read call's answer. */
export interface PluginFact {
  key: string;
  /** The words before the line's value, at most 40 characters. */
  label: string;
  /** The key of the read call answering the fact lines' texts. */
  call: string;
}

export const listActionSchema = z.strictObject({
  key: key('list action'),
  label,
  icon,
  job: z
    .string({ error: mustBe('job', 'text') })
    .describe('The key of the plugin’s job it starts, with the selected documents as its items.'),
  confirm,
  needs: z
    .enum(paperStackActions, {
      error: '"needs" must be one PaperStack action, such as documents.edit',
    })
    .default('documents.edit')
    .describe(
      'The one PaperStack action a person must hold to start it; documents.edit when left out.',
    ),
});

/** A plugin list action: a selection-bar button starting one job on the selected documents. */
export interface PluginListAction {
  key: string;
  /** Its words, at most 40 characters. */
  label: string;
  icon: PluginIcon;
  /** The key of the job it starts, with the selected documents as its items. */
  job: string;
  /** The question asked before it runs; none when left out. */
  confirm?: string | undefined;
  /** The one PaperStack action a person must hold to start it (documents.edit when left out). */
  needs: Action;
}

/** The levels some document actions imply; any other action implies Edit (ADR 0111). */
const levelsOfActions: Partial<Record<Action, 'view' | 'download' | 'delete'>> = {
  'documents.view': 'view',
  'documents.download': 'download',
  'documents.delete': 'delete',
};

/**
 * The folder level a list action's `needs` implies on each selected document (ADR 0111): View for
 * `documents.view`, Download for `documents.download`, Delete for `documents.delete`, Edit for any
 * other action.
 */
export const levelOfNeeds = (needs: Action): 'view' | 'download' | 'delete' | 'edit' =>
  levelsOfActions[needs] ?? 'edit';

/** What the entries of each `ui` list are called, and which calls they may name. */
const lists = {
  toolbar: {
    one: 'toolbar button',
    many: 'toolbar buttons',
    where: 'document',
    readsOnly: false,
    description:
      'The button in the header of the document page and details panel, and the viewer’s top bar.',
  },
  actions: {
    one: 'actions-menu item',
    many: 'actions-menu items',
    where: 'document',
    readsOnly: false,
    description: 'The items in the ⋯ menu of the document page and details panel.',
  },
  sections: {
    one: 'document page section',
    many: 'document page sections',
    where: 'document',
    readsOnly: true,
    description: 'The section on the document page’s Details tab, under Tags.',
  },
  tabs: {
    one: 'tab',
    many: 'tabs',
    where: 'document',
    readsOnly: true,
    description: 'The tab on the document page, under More after its own tabs.',
  },
  facts: {
    one: 'fact line',
    many: 'fact lines',
    where: 'document',
    readsOnly: true,
    description: 'The lines at the end of the Facts card on the document page and details panel.',
  },
  listActions: {
    one: 'list action',
    many: 'list actions',
    where: 'document',
    readsOnly: false,
    description: 'The buttons in the documents list’s selection bar, each starting a job.',
  },
  rowMenu: {
    one: 'row-menu item',
    many: 'row-menu items',
    where: 'document',
    readsOnly: false,
    description: 'The items in the menu of each row of the documents list.',
  },
  settingsSections: {
    one: 'settings section',
    many: 'settings sections',
    where: 'settings',
    readsOnly: true,
    description: 'The section on the plugin’s page under Settings → Plugins, below its form.',
  },
} satisfies Record<
  UIList,
  {
    one: string;
    many: string;
    where: 'document' | 'settings';
    readsOnly: boolean;
    description: string;
  }
>;

const mostOf = Object.fromEntries(
  Object.values(extensionPoints).map(({ list, most }) => [list, most]),
) as Record<UIList, number>;

const isList = (name: unknown): name is UIList =>
  typeof name === 'string' && Object.hasOwn(lists, name);

/** The `ui` lists whose entries are sections: any of them needs the UI file. */
export const sectionLists = Object.values(extensionPoints).flatMap(({ list, kind }) =>
  kind === 'section' ? [list] : [],
);

const listOf = <Entry extends z.ZodType>(list: UIList, entry: Entry) =>
  z
    .array(entry, { error: `"${list}" must be a list of entries` })
    .max(mostOf[list], { error: `"${list}" may list at most ${String(mostOf[list])}` })
    .describe(lists[list].description)
    .optional();

const path = (name: string, description: string) =>
  z
    .string({ error: mustBe(name, 'text') })
    .min(1, { error: `"${name}" must be a path` })
    .describe(description);

export const pluginUISchema = z
  .strictObject(
    {
      file: path(
        'file',
        'The plugin’s UI file, a prebuilt browser file in its folder; needed only for a section, a tab or a settings section.',
      ).optional(),
      css: path(
        'css',
        'An optional CSS file in the plugin’s folder, built on the app’s colours.',
      ).optional(),
      toolbar: listOf('toolbar', buttonSchema),
      actions: listOf('actions', buttonSchema),
      sections: listOf('sections', sectionSchema),
      tabs: listOf('tabs', sectionSchema),
      facts: listOf('facts', factSchema),
      listActions: listOf('listActions', listActionSchema),
      rowMenu: listOf('rowMenu', buttonSchema),
      settingsSections: listOf('settingsSections', sectionSchema),
    },
    { error: '"ui" must be an object' },
  )
  .describe('What the plugin adds to PaperStack, at each extension point.');

/** A checked `ui` block, with each list action's `needs` filled in. */
export interface PluginUI {
  /** The plugin's UI file, a prebuilt browser file in its folder. */
  file?: string | undefined;
  /** A CSS file in the plugin's folder, built on the app's colours. */
  css?: string | undefined;
  toolbar?: PluginButton[] | undefined;
  actions?: PluginButton[] | undefined;
  sections?: PluginSection[] | undefined;
  tabs?: PluginSection[] | undefined;
  facts?: PluginFact[] | undefined;
  listActions?: PluginListAction[] | undefined;
  rowMenu?: PluginButton[] | undefined;
  settingsSections?: PluginSection[] | undefined;
}

/** What an entry at `list`'s `index` is called in a problem. */
const entryName = (ui: unknown, list: unknown, index: number): string => {
  const entry = entryAt((ui as Record<string, unknown>)[String(list)], index);
  const name = typeof entry?.key === 'string' ? `\`${entry.key}\`` : String(index + 1);
  return `"ui" ${String(list)} ${name}`;
};

/** The problem with plugin `who` asking for `count` entries in `list`, more than it may. */
function overCap(who: string, list: UIList, count: number): string {
  const most = mostOf[list];
  const asked = `${String(count)} ${count === 1 ? lists[list].one : lists[list].many}`;
  return `${who} asks for ${asked}; at most ${String(most)} ${most === 1 ? 'is' : 'are'} allowed`;
}

/** The problems the schema finds in `ui` of plugin `who`, each naming its entry. */
function schemaProblems(ui: unknown, who: string): string[] {
  const read = pluginUISchema.safeParse(ui);
  if (read.success) return [];
  return read.error.issues.flatMap((issue) => {
    const [list, index] = issue.path;
    if (issue.code === 'unrecognized_keys') {
      const what = index === undefined ? 'the ui block' : 'an entry';
      const where = index === undefined ? '"ui"' : entryName(ui, list, Number(index));
      return issue.keys.map((each) => `${where}: "${each}" is not a property of ${what}`);
    }
    if (list === undefined) return [issue.message];
    if (issue.code === 'too_big' && index === undefined && isList(list))
      return [overCap(who, list, ((ui as Record<string, unknown[]>)[list] ?? []).length)];
    if (typeof index !== 'number') return [`"ui": ${issue.message}`];
    if (entryAt((ui as Record<string, unknown>)[String(list)], index) === undefined)
      return [`${entryName(ui, list, index)} must be an object`];
    return [`${entryName(ui, list, index)}: ${issue.message}`];
  });
}

/** The entries of the `ui` block as written, each with the list it is in and its place there. */
function entriesOf(ui: Record<string, unknown>) {
  return Object.values(extensionPoints).flatMap(({ list }) => {
    const written = ui[list];
    if (!Array.isArray(written)) return [];
    return written.flatMap((_, index) => {
      const entry = entryAt(written, index);
      return entry ? [{ list, index, entry }] : [];
    });
  });
}

/** The keys of the entries of a manifest list (`calls` or `jobs`), with each entry as read. */
function keyed(list: unknown): Map<string, Record<string, unknown>> {
  return new Map(
    (Array.isArray(list) ? list : []).flatMap((_, index) => {
      const entry = entryAt(list, index);
      return typeof entry?.key === 'string' ? [[entry.key, entry] as const] : [];
    }),
  );
}

/** The problems with an entry's `call`, named `name`, against the plugin's `calls`. */
function callProblems(
  name: string,
  list: UIList,
  call: string,
  calls: Map<string, Record<string, unknown>>,
): string[] {
  const named = calls.get(call);
  if (named === undefined)
    return [`${name}: "call" names "${call}", which is not one of the plugin’s calls`];
  const { one, where, readsOnly } = lists[list];
  const kind = String(named.kind);
  const callWhere = named.where === 'settings' ? 'settings' : 'document';
  return [
    ...(callWhere === where
      ? []
      : [`${name}: a ${one} may only name a ${where} call, and "${call}" is a ${callWhere} call`]),
    ...(readsOnly && kind !== 'read'
      ? [`${name}: a ${one} may only name a read call, and "${call}" is a ${kind} call`]
      : []),
  ];
}

/**
 * The problems with the `ui` block `ui` beyond its own shape, against the manifest's `calls` and
 * `jobs`: each entry names a listed call or job of the right kind and place, keys are used once,
 * and the file is there when there is a section.
 */
function crossProblems(ui: Record<string, unknown>, manifest: Record<string, unknown>): string[] {
  const calls = keyed(manifest.calls);
  const jobs = keyed(manifest.jobs);
  const seen = new Set<unknown>();
  const problems = entriesOf(ui).flatMap(({ list, index, entry }) => {
    const name = entryName(ui, list, index);
    const found: string[] = [];
    if (typeof entry.key === 'string' && seen.has(entry.key))
      found.push(`${name}: "key" is used by an earlier entry`);
    seen.add(entry.key);
    if (typeof entry.job === 'string' && !jobs.has(entry.job))
      found.push(`${name}: "job" names "${entry.job}", which is not one of the plugin’s jobs`);
    if (typeof entry.call === 'string') found.push(...callProblems(name, list, entry.call, calls));
    return found;
  });
  const hasSection = sectionLists.some((list) => {
    const written = ui[list];
    return Array.isArray(written) && written.length > 0;
  });
  if (hasSection && ui.file === undefined)
    problems.push(
      '"ui": "file" is needed when there is a document page section, a tab or a settings section',
    );
  return problems;
}

/**
 * The problems with the manifest's `ui` block, read against the rest of `manifest` (its shown
 * name, `calls` and `jobs`); none when it is good.
 */
export function uiProblems(ui: unknown, manifest: Readonly<Record<string, unknown>>): string[] {
  const { displayName } = manifest;
  const who = typeof displayName === 'string' && displayName !== '' ? displayName : 'The plugin';
  const problems = schemaProblems(ui, who);
  if (typeof ui !== 'object' || ui === null || Array.isArray(ui)) return problems;
  return [...problems, ...crossProblems(ui as Record<string, unknown>, manifest)];
}

/** A good `ui` block with each list action's `needs` filled in. */
export const readUI = (ui: unknown): PluginUI => pluginUISchema.parse(ui);
