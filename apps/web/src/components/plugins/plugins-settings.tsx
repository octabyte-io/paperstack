'use client';

import { useState } from 'react';
import { cantRunHere, type PluginList } from '@/plugin-list';
import { withSavedSettings } from '@/plugin-settings';
import {
  type NeedsAnswer,
  type PluginStep,
  listAfterStep,
  listAfterUninstall,
  turnOnFirst,
  withPlugin,
  withoutKept,
} from '@/plugin-steps';
import type { Plugin } from '@/plugin-list';
import type { PersonLooking } from '@/signed-in';
import { KeptData } from './kept-data';
import { CantRunHereStrip, NoPluginsYet, UnreadableFolders } from './plugin-notes';
import { type AskedStep, PluginStepDialog } from './plugin-step-dialog';
import { type OpenedFor, PluginTable } from './plugin-table';

/**
 * Settings → Plugins' list as loaded (`list`): the "Can't run here" strip, the table (or the calm
 * state with no plugins), the Kept rows of data kept after uninstalling, the "Can't be read" box,
 * and the pop-up of the step picked in a plugin's ⋯ menu (or "Install again" on a Kept row). A step taken shows at once: the plugin as the api answered it (and, when it needs others or others
 * need it, the list as the api then lists it, so their needs show as they now stand), or after
 * uninstalling, the list as the api now lists it. Turning on refused for empty required settings opens the plugin's
 * details instead, with those settings marked on its form. A save of a plugin's settings shows at
 * once too: what it still needs follows the save's answer. Turning on a plugin whose needed plugins
 * aren't running asks the api first, so a refusal shows before any approval pop-up; a plugin an
 * answer names opens its details. Each plugin's settings section is drawn for `person`.
 */
export function PluginsSettings({
  list: loaded,
  mayRunCommands,
  person,
  opened,
}: {
  list: PluginList;
  /** The plugin whose details open at once (`?plugin=<name>`, as Settings → System links it). */
  opened?: string | undefined;
  /** Whether the viewer may run plugins' commands (the Owner and Admins). */
  mayRunCommands: boolean;
  /** The person looking. */
  person?: PersonLooking | undefined;
}) {
  const [list, setList] = useState(loaded);
  const [asked, setAsked] = useState<AskedStep>();
  const [asking, setAsking] = useState(false);
  // A fresh pop-up for each step picked, so nothing of the last one's answer is left in it.
  const [askCount, setAskCount] = useState(0);
  // The details to open with the settings form's empty required fields marked.
  const [needed, setNeeded] = useState<OpenedFor | undefined>(
    opened === undefined ? undefined : { name: opened, needed: [], count: 0 },
  );
  const openStep = (plugin: Plugin, step: PluginStep, needs?: NeedsAnswer) => {
    setAsked({ plugin, step, needs });
    setAsking(true);
    setAskCount((count) => count + 1);
  };
  const openDetails = (name: string, keys: string[] = []) => {
    setNeeded((last) => ({ name, needed: keys, count: (last?.count ?? 0) + 1 }));
  };
  const ask = (plugin: Plugin, step: PluginStep) => {
    if (step !== 'enable' || plugin.unmetNeeds.length === 0) {
      openStep(plugin, step);
      return;
    }
    void turnOnFirst(plugin).then((outcome) => {
      if (outcome?.kind === 'done') {
        setList((shown) => withPlugin(shown, outcome.plugin));
        void listAfterStep(list, outcome.plugin).then(setList);
      } else if (outcome?.kind === 'failed' && outcome.needsSettings)
        openDetails(plugin.name, outcome.needsSettings);
      else openStep(plugin, step, outcome?.kind === 'failed' ? outcome.needs : undefined);
    });
  };

  return (
    <>
      <CantRunHereStrip plugins={cantRunHere(list)} />
      {list.plugins.length === 0 ? (
        <NoPluginsYet />
      ) : (
        <PluginTable
          plugins={list.plugins}
          mayRunCommands={mayRunCommands}
          person={person}
          opening={needed}
          onStep={ask}
          onSettingsSaved={(plugin, saved) => {
            setList((shown) => {
              const current = shown.plugins.find(({ name }) => name === plugin.name);
              return current ? withPlugin(shown, withSavedSettings(current, saved)) : shown;
            });
          }}
        />
      )}
      <KeptData
        list={list}
        onInstallAgain={(plugin) => {
          ask(plugin, 'install');
        }}
        onDeleted={(name) => {
          setList((shown) => withoutKept(shown, name));
        }}
      />
      <UnreadableFolders folders={list.unreadable} />
      <PluginStepDialog
        key={askCount}
        asked={asked}
        open={asking}
        onClose={() => {
          setAsking(false);
        }}
        onNeedsSettings={(plugin, keys) => {
          openDetails(plugin.name, keys);
        }}
        listed={new Set(list.plugins.map(({ name }) => name))}
        onOpenPlugin={openDetails}
        onDone={(outcome) => {
          if (outcome.kind === 'done') {
            setList((shown) => withPlugin(shown, outcome.plugin));
            void listAfterStep(list, outcome.plugin).then(setList);
          } else if (asked) {
            void listAfterUninstall(list, asked.plugin.name).then(setList);
          }
        }}
      />
    </>
  );
}
