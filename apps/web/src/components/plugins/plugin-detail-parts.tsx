'use client';

import { Fact, Facts } from '@paperstack/ui/components/facts';
import { Pill } from '@paperstack/ui/components/pill';
import { useState } from 'react';
import { scopeWords } from '@/access-tokens';
import { type Plugin, statePill, strongOf } from '@/plugin-list';
import type { PluginSettings } from '@/plugin-settings';
import type { PersonLooking } from '@/signed-in';
import { DetailsPart } from './details-part';
import { PluginDataLine } from './plugin-data-line';
import { type PluginOpening, PluginNeedsFacts } from './plugin-needs-facts';
import { PluginSettingsForm } from './plugin-settings-form';
import { PluginSettingsSection } from './plugin-settings-section';

// The parts of a plugin's details that its details panel and its page both show.

/**
 * A plugin's facts card: state, version, the plugins it needs and that need it (each opening its
 * details or linking to its page, as `opening` says), the PaperStack versions it fits, its fixed
 * name and, once installed, the data it keeps.
 */
export function PluginFactsCard({
  plugin,
  plugins,
  ...opening
}: PluginOpening & { plugin: Plugin; plugins: readonly Plugin[] }) {
  const pill = statePill(plugin);
  return (
    <Facts>
      <Fact name="State">
        <Pill tone={pill.tone}>{pill.label}</Pill>
      </Fact>
      <Fact name="Version">{plugin.version}</Fact>
      <PluginNeedsFacts plugin={plugin} plugins={plugins} {...opening} />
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
  );
}

/** What stops a plugin from running here, one line each; nothing when nothing does. */
export function PluginProblems({ problems }: { problems: readonly string[] }) {
  if (problems.length === 0) return null;
  return (
    <DetailsPart title="Problems">
      <ul className="list-disc space-y-0.5 pl-5 text-sm text-ink-2">
        {problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    </DetailsPart>
  );
}

/**
 * An installed plugin's settings form with, under it, its settings section drawn for `person`
 * afresh after each save; `needed` settings marked on the form; each save handed to `onSaved`.
 */
export function PluginSettingsPart({
  plugin,
  needed,
  person,
  onSaved,
}: {
  plugin: Plugin;
  needed: readonly string[];
  person: PersonLooking | undefined;
  onSaved?: ((saved: PluginSettings) => void) | undefined;
}) {
  // Counts the form's saves: the settings section is drawn afresh after each.
  const [saves, setSaves] = useState(0);
  return (
    <>
      <PluginSettingsForm
        key={`${plugin.name} ${needed.join(' ')}`}
        name={plugin.name}
        displayName={plugin.displayName}
        needed={needed}
        onSaved={(saved) => {
          setSaves((count) => count + 1);
          onSaved?.(saved);
        }}
      />
      <PluginSettingsSection plugin={plugin} person={person} draws={saves} />
    </>
  );
}

/** The scopes a plugin asks for in plain words, each with its name, the strong ones marked. */
export function PluginScopes({ scopes }: { scopes: Plugin['scopes'] }) {
  const strong = new Set(strongOf(scopes));
  return (
    <DetailsPart title="Scopes asked for">
      {scopes.length === 0 ? (
        <p className="text-sm text-ink-3">None</p>
      ) : (
        <ul className="space-y-1.5 text-sm">
          {scopes.map((scope) => (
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
  );
}

/** The events a plugin wants to hear, by their names. */
export function PluginEvents({ events }: { events: Plugin['events'] }) {
  return (
    <DetailsPart title="Events it hears">
      {events.length === 0 ? (
        <p className="text-sm text-ink-3">None</p>
      ) : (
        <ul className="space-y-1 font-mono text-xs text-ink-2">
          {events.map((event) => (
            <li key={event}>{event}</li>
          ))}
        </ul>
      )}
    </DetailsPart>
  );
}
