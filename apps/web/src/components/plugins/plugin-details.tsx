import { Pill } from '@paperstack/ui/components/pill';
import { officialBadge, type Plugin } from '@/plugin-list';
import type { PluginSettings } from '@/plugin-settings';
import type { PluginStep } from '@/plugin-steps';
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
import { ReadyToRun } from './ready-to-run';
import { PluginWork } from './plugin-work';

/**
 * A plugin's details in the floating panel: its name with its official badge and description, for one that
 * needs other plugins its "Ready to run?" checklist, its facts (state, version, the plugins it needs
 * and that need it, each a link to its details, the PaperStack versions it fits, its fixed name and,
 * once installed, the data it keeps), once
 * installed its settings form with, under it, its settings section (for `person`, when they may
 * manage plugins), for one who may run them (`mayRunCommands`: the Owner and Admins)
 * its commands and job runs, once installed what it adds to PaperStack, the scopes it asks for in plain words with the strong ones marked, and the events
 * it wants to hear.
 */
export function PluginDetails({
  plugin,
  plugins = [plugin],
  mayRunCommands,
  needed = [],
  onOpen,
  onStep,
  onSettingsSaved,
  person,
}: {
  plugin: Plugin;
  /** Every plugin listed, to find the ones it needs and that need it. */
  plugins?: readonly Plugin[];
  mayRunCommands: boolean;
  /** Opens the details of the plugin named `name`, from a link to it. */
  onOpen?: (name: string) => void;
  /** A step picked as a fix in its "Ready to run?" checklist, for the plugin it needs. */
  onStep?: (plugin: Plugin, step: PluginStep) => void;
  /** The settings to mark on its form as needed before it can be turned on. */
  needed?: readonly string[];
  /** Hears each save of its settings form, with the api's answer. */
  onSettingsSaved?: (saved: PluginSettings) => void;
  /** The person looking, whom its settings section is drawn for. */
  person?: PersonLooking | undefined;
}) {
  const badge = officialBadge(plugin);
  const open = (name: string) => {
    onOpen?.(name);
  };
  const step = (found: Plugin, picked: PluginStep) => {
    onStep?.(found, picked);
  };
  return (
    <>
      <div className="pt-3 pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">{plugin.displayName}</h2>
          {badge && <Pill tone={badge.tone}>{badge.label}</Pill>}
        </div>
        {plugin.description && <p className="mt-1 text-sm text-ink-2">{plugin.description}</p>}
      </div>
      <ReadyToRun plugin={plugin} plugins={plugins} onOpen={open} onStep={step} />
      <PluginFactsCard plugin={plugin} plugins={plugins} onOpen={open} />
      <PluginProblems problems={plugin.problems} />
      {plugin.installed !== null && (
        <DetailsPart title="Settings">
          <PluginSettingsPart
            plugin={plugin}
            needed={needed}
            person={person}
            onSaved={onSettingsSaved}
          />
        </DetailsPart>
      )}
      {mayRunCommands && (plugin.commands.length > 0 || plugin.installed !== null) && (
        <PluginWork key={plugin.name} plugin={plugin} />
      )}
      {plugin.installed !== null && <PluginAdds adds={plugin.adds} />}
      <PluginScopes scopes={plugin.scopes} />
      <PluginEvents events={plugin.events} />
    </>
  );
}
