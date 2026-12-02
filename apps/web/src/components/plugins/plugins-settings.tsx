'use client';

import { useState } from 'react';
import { cantRunHere, type PluginList } from '@/plugin-list';
import { withSavedSettings } from '@/plugin-settings';
import { withPlugin, withoutKept } from '@/plugin-steps';
import type { PersonLooking } from '@/signed-in';
import { KeptData } from './kept-data';
import { CantRunHereStrip, NoPluginsYet, UnreadableFolders } from './plugin-notes';
import { type OpenedFor, PluginTable } from './plugin-table';
import { usePluginSteps } from './use-plugin-steps';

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
  // The details to open with the settings form's empty required fields marked.
  const [needed, setNeeded] = useState<OpenedFor | undefined>(
    opened === undefined ? undefined : { name: opened, needed: [], count: 0 },
  );
  const openDetails = (name: string, keys: string[] = []) => {
    setNeeded((last) => ({ name, needed: keys, count: (last?.count ?? 0) + 1 }));
  };
  const { ask, dialog } = usePluginSteps({
    list,
    setList,
    onNeedsSettings: (plugin, keys) => {
      openDetails(plugin.name, keys);
    },
    onOpenPlugin: openDetails,
  });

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
      {dialog}
    </>
  );
}
