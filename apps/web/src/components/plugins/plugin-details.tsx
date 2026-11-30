import { Fact, Facts } from '@paperstack/ui/components/facts';
import { Pill } from '@paperstack/ui/components/pill';
import { useState } from 'react';
import { scopeWords } from '@/access-tokens';
import { officialBadge, type Plugin, statePill, strongOf } from '@/plugin-list';
import type { PluginSettings } from '@/plugin-settings';
import type { PluginStep } from '@/plugin-steps';
import type { PersonLooking } from '@/signed-in';
import { DetailsPart } from './details-part';
import { PluginAdds } from './plugin-adds';
import { PluginDataLine } from './plugin-data-line';
import { PluginNeedsFacts } from './plugin-needs-facts';
import { ReadyToRun } from './ready-to-run';
import { PluginSettingsForm } from './plugin-settings-form';
import { PluginSettingsSection } from './plugin-settings-section';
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
  // Counts the form's saves: the settings section is drawn afresh after each.
  const [saves, setSaves] = useState(0);
  const pill = statePill(plugin);
  const badge = officialBadge(plugin);
  const strong = new Set(strongOf(plugin.scopes));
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
      <Facts>
        <Fact name="State">
          <Pill tone={pill.tone}>{pill.label}</Pill>
        </Fact>
        <Fact name="Version">{plugin.version}</Fact>
        <PluginNeedsFacts plugin={plugin} plugins={plugins} onOpen={open} />
        {plugin.paperstack !== null && <Fact name="Fits PaperStack">{plugin.paperstack}</Fact>}
        <Fact name="Name">
          <span className="font-mono text-xs">{plugin.name}</span>
        </Fact>
        {plugin.installed !== null && (
          <Fact name="Data it keeps">
            <PluginDataLine key={plugin.name} name={plugin.name} />
          </Fact>
        )}
      </Facts>
      {plugin.problems.length > 0 && (
        <DetailsPart title="Problems">
          <ul className="list-disc space-y-0.5 pl-5 text-sm text-ink-2">
            {plugin.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </DetailsPart>
      )}
      {plugin.installed !== null && (
        <DetailsPart title="Settings">
          <PluginSettingsForm
            key={`${plugin.name} ${needed.join(' ')}`}
            name={plugin.name}
            displayName={plugin.displayName}
            needed={needed}
            onSaved={(saved) => {
              setSaves((count) => count + 1);
              onSettingsSaved?.(saved);
            }}
          />
          <PluginSettingsSection plugin={plugin} person={person} draws={saves} />
        </DetailsPart>
      )}
      {mayRunCommands && (plugin.commands.length > 0 || plugin.installed !== null) && (
        <PluginWork key={plugin.name} plugin={plugin} />
      )}
      {plugin.installed !== null && <PluginAdds adds={plugin.adds} />}
      <DetailsPart title="Scopes asked for">
        {plugin.scopes.length === 0 ? (
          <p className="text-sm text-ink-3">None</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {plugin.scopes.map((scope) => (
              <li key={scope} className="flex items-start justify-between gap-2">
                <span>
                  <span className="block">{scopeWords(scope)}</span>
                  <span className="block font-mono text-xs text-ink-3">{scope}</span>
                </span>
                {strong.has(scope) && <Pill tone="warning">Strong</Pill>}
              </li>
            ))}
          </ul>
        )}
      </DetailsPart>
      <DetailsPart title="Events it hears">
        {plugin.events.length === 0 ? (
          <p className="text-sm text-ink-3">None</p>
        ) : (
          <ul className="space-y-1 font-mono text-xs text-ink-2">
            {plugin.events.map((event) => (
              <li key={event}>{event}</li>
            ))}
          </ul>
        )}
      </DetailsPart>
    </>
  );
}
