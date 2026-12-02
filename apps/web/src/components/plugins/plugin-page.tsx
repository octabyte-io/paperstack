'use client';

import { type OverflowTab, OverflowTabs } from '@paperstack/ui/components/overflow-tabs';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { type Plugin, type PluginList, type PluginPageTab, pluginPageAddress } from '@/plugin-list';
import { withSavedSettings } from '@/plugin-settings';
import { withPlugin } from '@/plugin-steps';
import type { PersonLooking } from '@/signed-in';
import { DetailsPart } from './details-part';
import { PluginAdds } from './plugin-adds';
import {
  PluginEvents,
  PluginFactsCard,
  PluginProblems,
  PluginScopes,
  PluginSettingsPart,
} from './plugin-detail-parts';
import { NoSuchPlugin, PluginPageHeader } from './plugin-page-header';
import { PluginWork } from './plugin-work';
import { ReadyToRun } from './ready-to-run';
import { usePluginSteps } from './use-plugin-steps';

/** The tabs of a plugin's page. */
type PluginTab = 'overview' | PluginPageTab;

/** The tabs `plugin`'s page shows: Settings once installed, Commands & jobs to `mayRunCommands`. */
const tabsOf = (plugin: Plugin, mayRunCommands: boolean): OverflowTab<PluginTab>[] => [
  { value: 'overview', label: 'Overview' },
  ...(plugin.installed === null ? [] : [{ value: 'settings' as const, label: 'Settings' }]),
  ...(mayRunCommands ? [{ value: 'jobs' as const, label: 'Commands & jobs' }] : []),
  { value: 'scopes', label: 'Scopes & events' },
];

/** Overview: its description, "Ready to run?", what it adds, its problems and its facts. */
function Overview({
  plugin,
  plugins,
  onStep,
}: {
  plugin: Plugin;
  plugins: readonly Plugin[];
  onStep: Parameters<typeof ReadyToRun>[0]['onStep'];
}) {
  const opening = { onOpen: () => undefined, addressOf: pluginPageAddress };
  return (
    <div className="gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0">
        {plugin.description && <p className="mb-4 text-sm text-ink">{plugin.description}</p>}
        <ReadyToRun plugin={plugin} plugins={plugins} onStep={onStep} {...opening} />
        {plugin.installed !== null && <PluginAdds adds={plugin.adds} />}
        <PluginProblems problems={plugin.problems} />
      </div>
      <DetailsPart title="Facts">
        <PluginFactsCard plugin={plugin} plugins={plugins} {...opening} />
      </DetailsPart>
    </div>
  );
}

/**
 * A plugin's own page under Settings › Plugins, for the plugin named `name` in the loaded `list`:
 * its header with its next-step button and ⋯ menu, then its tabs: Overview, Settings (once
 * installed: its settings form and settings section, drawn for `person`), Commands & jobs (for
 * one who may run commands, `mayRunCommands`) and Scopes & events. Every step runs the same pop-ups
 * as on the plugins list, and shows at once. Turning on refused for empty required settings opens
 * the Settings tab with them marked; a plugin a pop-up or a fact names opens its own page. It opens
 * on `tab` when given and shown (else Overview), with the `needed` settings marked on its form. A
 * name no plugin has (any more) shows the not-found state.
 */
export function PluginPage({
  list: loaded,
  name,
  mayRunCommands,
  person,
  tab: opened = 'overview',
  needed: openedNeeds = [],
}: {
  list: PluginList;
  name: string;
  mayRunCommands: boolean;
  person?: PersonLooking | undefined;
  /** The tab to open on, as its address names it. */
  tab?: PluginTab | undefined;
  /** The settings to mark on its form as needed, as its address names them. */
  needed?: readonly string[] | undefined;
}) {
  const router = useRouter();
  const [list, setList] = useState(loaded);
  const [tab, setTab] = useState<PluginTab>(opened);
  // The settings to mark on the form, with a count that redraws it for each ask.
  const [needed, setNeeded] = useState({ keys: openedNeeds, count: 0 });
  const openPlugin = (other: string) => {
    if (other === name) setTab('overview');
    else router.push(pluginPageAddress(other));
  };
  const { ask, dialog } = usePluginSteps({
    list,
    setList,
    onNeedsSettings: (asked, keys) => {
      if (asked.name !== name) {
        openPlugin(asked.name);
        return;
      }
      setTab('settings');
      setNeeded((last) => ({ keys, count: last.count + 1 }));
    },
    onOpenPlugin: openPlugin,
  });

  const plugin = list.plugins.find((each) => each.name === name);
  if (!plugin) return <NoSuchPlugin name={name} />;
  const tabs = tabsOf(plugin, mayRunCommands);
  const shown = tabs.find(({ value }) => value === tab) ?? tabs[0];
  return (
    <>
      <PluginPageHeader
        plugin={plugin}
        onStep={(step) => {
          ask(plugin, step);
        }}
      />
      <div className="border-b border-line px-4 pb-2 sm:px-5">
        <OverflowTabs
          label="Plugin"
          tabs={tabs}
          kept={1}
          value={shown?.value ?? 'overview'}
          onChange={setTab}
        />
      </div>
      <div role="tabpanel" aria-label={shown?.label} className="px-4 pt-1 pb-6 sm:px-5">
        {shown?.value === 'overview' && (
          <Overview plugin={plugin} plugins={list.plugins} onStep={ask} />
        )}
        {shown?.value === 'settings' && (
          <DetailsPart title="Settings">
            <PluginSettingsPart
              key={needed.count}
              plugin={plugin}
              needed={needed.keys}
              person={person}
              onSaved={(saved) => {
                setList((now) => withPlugin(now, withSavedSettings(plugin, saved)));
              }}
            />
          </DetailsPart>
        )}
        {shown?.value === 'jobs' && (
          <PluginWork
            key={plugin.name}
            plugin={plugin}
            empty={
              <p className="mt-5 text-sm text-ink-2">
                {plugin.displayName} has no commands, and no job runs yet.
              </p>
            }
          />
        )}
        {shown?.value === 'scopes' && (
          <div className="gap-6 lg:grid lg:grid-cols-2">
            <PluginScopes scopes={plugin.scopes} />
            <PluginEvents events={plugin.events} />
          </div>
        )}
      </div>
      {dialog}
    </>
  );
}
