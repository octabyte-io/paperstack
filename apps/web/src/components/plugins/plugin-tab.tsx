'use client';

import { useCallback } from 'react';
import {
  OfficialCard,
  PluginPart,
  SandboxedCard,
  useSectionProps,
} from '@/components/plugins/plugin-sections';
import type { DocumentPluginUI } from '@/components/plugins/plugin-ui-registry';
import { SandboxedSection } from '@/components/plugins/sandboxed-section';
import type { Document } from '@/document-list';
import type { PluginUI, SectionOn } from '@/plugin-ui';
import type { PersonLooking } from '@/signed-in';

// A plugin tab (ADR 0107): a plugin section filling a tab of the document page, under "More" after
// its own tabs. Its header is drawn at once from the manifest; its UI file (or, for a plugin that isn't
// official, its sandboxed frame) loads only once the tab is opened, and goes when another tab is
// picked. It keeps showing, with new props, when the person moves to another document.

/** The line a tab shows in place of its body once its plugin was turned off. */
function TurnedOff({ plugin }: { plugin: PluginUI }) {
  return <p className="px-3 py-2 text-ink-3">{plugin.displayName} was turned off</p>;
}

/** The body of an official plugin's tab: what its UI file draws, in our page. */
function NativeTabBody({
  ui,
  entry: { plugin, section },
  document,
  person,
  off,
  onOff,
}: {
  ui: DocumentPluginUI;
  entry: SectionOn;
  document: Document;
  person: PersonLooking;
  off: boolean;
  onOff: () => void;
}) {
  const props = useSectionProps(ui, plugin, document, person, onOff);
  return (
    <OfficialCard>
      {off ? (
        <TurnedOff plugin={plugin} />
      ) : (
        <PluginPart plugin={plugin} list="tabs" part={section.key} props={props} />
      )}
    </OfficialCard>
  );
}

/**
 * The body of the plugin tab `entry` on `document` for `person`: in the "Official plugin" card, or
 * in a sandboxed frame filling the "Not official · sandboxed" card (ADR 0105); or, once its plugin
 * was turned off (`off`), the line saying so. A request refused because the plugin was turned off
 * takes its entries off the page.
 */
export function PluginTabBody({
  ui,
  entry,
  document,
  person,
  off,
}: {
  ui: DocumentPluginUI;
  entry: SectionOn;
  document: Document;
  person: PersonLooking;
  off: boolean;
}) {
  const { plugin, section } = entry;
  const { turnedOff, refresh } = ui;
  const onOff = useCallback(() => {
    turnedOff(plugin.name);
  }, [turnedOff, plugin.name]);
  if (plugin.frame === null)
    return (
      <NativeTabBody
        ui={ui}
        entry={entry}
        document={document}
        person={person}
        off={off}
        onOff={onOff}
      />
    );
  return (
    <SandboxedCard>
      {off ? (
        <TurnedOff plugin={plugin} />
      ) : (
        <SandboxedSection
          plugin={plugin}
          frame={plugin.frame}
          section={section}
          document={document}
          person={person}
          fill
          onRefresh={() => {
            refresh(document);
          }}
          onTurnedOff={onOff}
          onStale={ui.reread}
        />
      )}
    </SandboxedCard>
  );
}
