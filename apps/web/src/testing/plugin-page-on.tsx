import { PluginPage } from '@/components/plugins/plugin-page';
import type { Plugin, PluginPageTab } from '@/plugin-list';
import type { PersonLooking } from '@/signed-in';

/**
 * The page of `plugin`, the only plugin listed, opened on `tab` (Overview when left out or not
 * shown), for one who may run its commands unless `mayRunCommands` says otherwise. A test file
 * drawing it stands in for `next/navigation`, since the page asks for the router.
 */
export function PluginPageOn({
  plugin,
  tab,
  mayRunCommands = true,
  person,
}: {
  plugin: Plugin;
  tab?: PluginPageTab;
  mayRunCommands?: boolean;
  person?: PersonLooking;
}) {
  return (
    <PluginPage
      list={{ paperstackVersion: '1.0.0', plugins: [plugin], unreadable: [], kept: [] }}
      name={plugin.name}
      tab={tab}
      mayRunCommands={mayRunCommands}
      person={person}
    />
  );
}
