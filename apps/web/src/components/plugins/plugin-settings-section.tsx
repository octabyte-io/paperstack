'use client';

import { createElement, type ReactNode, useEffect, useMemo, useState } from 'react';
import { askPluginCall } from '@/components/plugins/plugin-ui-registry';
import { type Plugin, runsNow } from '@/plugin-list';
import type { PersonLooking } from '@/signed-in';
import {
  CouldNotShow,
  OfficialCard,
  partOf,
  partProps,
  PartTitle,
  SandboxedCard,
  SectionCatcher,
  type SettingsSectionProps,
  usePluginApi,
  usePluginFile,
} from './plugin-sections';
import { SandboxedSection } from './sandboxed-section';
import { CouldNotLoad, SectionLoading } from './section-loading';
import { askSettingsCall } from './settings-calls';

// A plugin's settings section (ADR 0109): the plugin-drawn part of its page under Settings →
// Plugins, under its settings form, for the Owner and Admins. It sits in its own box and acts at
// once: it is outside the form, so its buttons never join the form's Save bar, and it is given no
// setting values, only calls that read the saved ones on the server.

/** The section of a plugin that has one. */
type Section = NonNullable<Plugin['settingsSection']>;

/** How the section's own read call (when it names one) went: asked, answered or failed. */
type ReadState = 'asking' | 'answered' | 'failed';

/** Asks plugin `name`'s read call `call` once (none to ask when `null`): how it went. */
function useReadCall(name: string, call: string | null): ReadState {
  const [state, setState] = useState<ReadState>(call === null ? 'answered' : 'asking');
  useEffect(() => {
    if (call === null) return;
    let gone = false;
    void askPluginCall({ plugin: { name }, call }, (status) => status === 200).then((answered) => {
      if (!gone) setState(answered ? 'answered' : 'failed');
    });
    return () => {
      gone = true;
    };
  }, [name, call]);
  return state;
}

/**
 * The box's body: "Couldn't load" when its UI file or its read call fails, "Couldn't show this
 * part" when the file lacks it or it throws, otherwise what the plugin draws with `props`.
 */
function SectionBody({
  plugin,
  section,
  props,
}: {
  plugin: Plugin;
  section: Section;
  props: SettingsSectionProps;
}) {
  const file = usePluginFile(section);
  const read = useReadCall(plugin.name, section.call);
  if (file.kind === 'failed' || read === 'failed') return <CouldNotLoad />;
  if (file.kind === 'loading' || read === 'asking') return <SectionLoading />;
  const Drawn = partOf<SettingsSectionProps>(file.module, 'settingsSections', section.key);
  if (!Drawn) return <CouldNotShow />;
  return (
    // What the plugin draws itself is marked as the plugin's.
    <div data-plugin={plugin.name}>
      <SectionCatcher plugin={plugin.name} section={section.key}>
        {/* A component of the plugin's file, looked up by its key, never made here. */}
        {createElement(Drawn, props)}
      </SectionCatcher>
    </div>
  );
}

/**
 * The settings section of official `plugin` for `person`, drawn afresh each time `draws` changes
 * (after each save of the form) and on its own `refresh()`. Its `call` runs only the plugin's
 * settings calls, with no document; any other call is refused without asking the api.
 */
function NativeSettingsSection({
  plugin,
  section,
  person,
  draws,
}: {
  plugin: Plugin;
  section: Section;
  person: PersonLooking;
  draws: number;
}) {
  const [refreshes, setRefreshes] = useState(0);
  const api = usePluginApi(plugin.name);
  const props = useMemo(
    () =>
      partProps({
        plugin,
        person,
        api,
        call: (name, input) => askSettingsCall(plugin, section.settingsCalls, name, input),
        refresh: () => {
          setRefreshes((count) => count + 1);
        },
      }),
    [person, plugin, section, api],
  );
  return (
    <SettingsBox title={section.title}>
      <OfficialCard>
        <SectionBody
          key={`${String(draws)}/${String(refreshes)}`}
          plugin={plugin}
          section={section}
          props={props}
        />
      </OfficialCard>
    </SettingsBox>
  );
}

/**
 * The settings section of `plugin`, which isn't official, for `person`: drawn in a sandboxed frame
 * from its plugin's frame page `frame`, afresh after each save of the form (as `draws` changes)
 * and on its own `refresh()`. Its bridge runs only the plugin's settings calls, with no document;
 * a call that finds the plugin turned off leaves the grey line in its place.
 */
function SandboxedSettingsSection({
  plugin,
  section,
  frame,
  person,
  draws,
}: {
  plugin: Plugin;
  section: Section;
  frame: string;
  person: PersonLooking;
  draws: number;
}) {
  const [refreshes, setRefreshes] = useState(0);
  const [off, setOff] = useState(false);
  if (off) return <GreyLine plugin={plugin} />;
  return (
    <SettingsBox title={section.title}>
      <SandboxedCard>
        <SandboxedSection
          key={`${String(draws)}/${String(refreshes)}`}
          plugin={plugin}
          frame={frame}
          section={section}
          settingsCalls={section.settingsCalls}
          person={person}
          onRefresh={() => {
            setRefreshes((count) => count + 1);
          }}
          onTurnedOff={() => {
            setOff(true);
          }}
          // Its address comes from the plugin read, which the page reads again on its own.
          onStale={() => Promise.resolve()}
        />
      </SandboxedCard>
    </SettingsBox>
  );
}

/** Where a settings section sits under the form: its title over its card (`children`). */
function SettingsBox({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-6">
      <PartTitle title={title} />
      {children}
    </section>
  );
}

/** The grey line in place of `plugin`'s settings section while it doesn't run. */
function GreyLine({ plugin }: { plugin: Plugin }) {
  return (
    <p className="mt-6 text-sm text-ink-3">
      {plugin.displayName}’s own settings show here once it’s on and running
    </p>
  );
}

/**
 * The states of a plugin whose manifest was read, so whether it has a settings section is known;
 * in any other its folder is missing, can't be read, or holds a version not taken in.
 */
const manifestRead: readonly Plugin['state'][] = [
  'available',
  'installed',
  'enabled',
  'doesnt_fit',
];

/**
 * Under `plugin`'s settings form, for a `person` who may manage plugins (the Owner and Admins;
 * nothing for anyone else): its settings section while it runs, or one grey line in its place
 * while it is off or held off (its folder missing or unreadable among them: then what it adds
 * isn't known, so the line shows for any plugin). An official plugin's section shows natively, one
 * that isn't official's in a sandboxed frame. `draws` changes after each save.
 */
export function PluginSettingsSection({
  plugin,
  person,
  draws,
}: {
  plugin: Plugin;
  person: PersonLooking | undefined;
  draws: number;
}) {
  if (!person?.can.includes('plugins.manage')) return null;
  const section = plugin.settingsSection;
  const unknown = !manifestRead.includes(plugin.state);
  if (!runsNow(plugin) && (section !== null || unknown)) return <GreyLine plugin={plugin} />;
  if (section?.frame != null)
    return (
      <SandboxedSettingsSection
        plugin={plugin}
        section={section}
        frame={section.frame}
        person={person}
        draws={draws}
      />
    );
  if (section?.file == null) return null;
  return <NativeSettingsSection plugin={plugin} section={section} person={person} draws={draws} />;
}
