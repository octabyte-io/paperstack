'use client';

import type { OverflowTab } from '@paperstack/ui/components/overflow-tabs';
import { type ReactNode, useState } from 'react';
import type { Document } from '@/document-list';
import { type SectionOn, shownTabTitle } from '@/plugin-ui';

/** A plugin's tab on a document, as a tab strip names it: `plugin:<name>/<key>`. */
export type PluginTabValue = `plugin:${string}`;

/** The plugin tabs a document shows, and how each one's body is drawn. */
export interface PluginTabs {
  /** The plugin tabs, in their order, after the document's own tabs. */
  entries: readonly SectionOn[];
  /** Draws `entry`'s body, or the line saying its plugin was turned off (`off`). */
  body: (entry: SectionOn, off: boolean) => ReactNode;
}

/** A plugin tab shown, and whether its plugin was turned off since (`off`). */
export interface ShownPluginTab {
  entry: SectionOn;
  off: boolean;
}

/** The tab value of the plugin tab `entry`. */
const pluginTab = ({ plugin, section }: SectionOn): PluginTabValue =>
  `plugin:${plugin.name}/${section.key}`;

/** A plugin tab in the strip: its title cut short, the full one on hover when cut. */
const stripTab = (entry: SectionOn): OverflowTab<PluginTabValue> => {
  const { title } = entry.section;
  const label = shownTabTitle(title);
  return { value: pluginTab(entry), label, title: label === title ? undefined : title };
};

/** The plugin tab last shown, on which document: its label stays once its plugin is turned off. */
interface KeptTab {
  entry: SectionOn;
  documentId: string;
}

/**
 * The tab strip of a document's `own` tabs (the first of them shown by default), then the plugins'
 * `pluginTabs`, with the `chosen` tab: what the strip lists (`tabs`, the own ones always kept) and
 * its `value`, and what shows (`shown`): one of the own tabs, or a plugin tab. A plugin tab shown
 * on `document` keeps its place, its body saying its plugin was turned off, once a read of the
 * plugins drops it; any other plugin tab not on `document` falls back to the first own tab.
 */
export function useDocumentTabs<Own extends string>({
  own,
  chosen,
  document,
  pluginTabs,
}: {
  own: readonly OverflowTab<Own>[];
  chosen: Own | PluginTabValue;
  document: Document | undefined;
  pluginTabs: PluginTabs | undefined;
}) {
  const entries = pluginTabs?.entries ?? [];
  const [kept, setKept] = useState<KeptTab>();
  const live = entries.find((entry) => pluginTab(entry) === chosen);
  if (
    live &&
    document &&
    (kept === undefined || pluginTab(kept.entry) !== chosen || kept.documentId !== document.id)
  )
    setKept({ entry: live, documentId: document.id });
  const first = own[0]?.value as Own;
  const isOwn = (value: Own | PluginTabValue): value is Own =>
    own.some((tab) => tab.value === value);
  let shown: Own | ShownPluginTab = first;
  if (isOwn(chosen)) shown = chosen;
  else if (live) shown = { entry: live, off: false };
  else if (kept && pluginTab(kept.entry) === chosen && kept.documentId === document?.id)
    shown = { entry: kept.entry, off: true };
  const offTab = typeof shown === 'object' && shown.off ? [shown.entry] : [];
  return {
    tabs: [...own, ...[...entries, ...offTab].map(stripTab)] as OverflowTab<Own | PluginTabValue>[],
    kept: own.length,
    value: typeof shown === 'object' ? pluginTab(shown.entry) : shown,
    shown,
  };
}

/** The body of the plugin tab `shown` (a plugin tab keeps showing, with new props, on another document). */
export function PluginTabPanel({
  shown,
  pluginTabs,
}: {
  shown: ShownPluginTab;
  pluginTabs: PluginTabs;
}) {
  return (
    <div
      role="tabpanel"
      aria-label={shown.entry.section.title}
      key={pluginTab(shown.entry)}
      className="mt-3"
    >
      {pluginTabs.body(shown.entry, shown.off)}
    </div>
  );
}
