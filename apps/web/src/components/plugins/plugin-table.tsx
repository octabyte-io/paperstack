'use client';

import { FloatingPanel } from '@paperstack/ui/components/floating-panel';
import { cn } from '@paperstack/ui/lib/cn';
import { useState } from 'react';
import { type Plugin, waitingOnPlugins } from '@/plugin-list';
import type { PluginStep } from '@/plugin-steps';
import { PluginDetails } from './plugin-details';
import { WaitingOnPluginsStrip } from './plugin-notes';
import { PluginRow, pluginColumns } from './plugin-row';

/** The table's heading row. */
function PluginTableHead() {
  return (
    <div
      role="row"
      className={cn(
        pluginColumns,
        'border-b border-line px-4 py-2 text-xs font-medium text-ink-2 sm:px-5',
      )}
    >
      <span role="columnheader">Plugin</span>
      <span role="columnheader" className="hidden md:block">
        Version
      </span>
      <span role="columnheader">State</span>
      <span role="columnheader" className="hidden md:block">
        Scopes
      </span>
      <span role="columnheader">
        <span className="sr-only">Actions</span>
      </span>
    </div>
  );
}

/**
 * A plugin's details to open from outside the table: its `name`, the settings to mark on its form as
 * `needed`, and a `count` that tells each ask apart (asking again opens it again).
 */
export interface OpenedFor {
  name: string;
  needed: string[];
  count: number;
}

/**
 * Settings → Plugins' table: every readable plugin, by name, under the "Waiting on another plugin"
 * strip when a plugin is held off for one it needs; each ⋯ menu offering the steps its
 * state allows (`onStep`). Each plugin's name links to its page; clicking elsewhere on its row
 * (or Details in its ⋯ menu) opens its quick look in the floating panel from the right, whose
 * next-step button is handed to `onStep` too; the panel keeps its last plugin while it slides away.
 * Each new `opening` opens that plugin's quick look, its `needed` settings named there.
 */
export function PluginTable({
  plugins,
  mayRunCommands,
  opening,
  onStep,
}: {
  plugins: Plugin[];
  opening?: OpenedFor | undefined;
  /** Whether the viewer may run plugins' commands (the Owner and Admins). */
  mayRunCommands: boolean;
  /** A step picked in a plugin's ⋯ menu or on its next-step button. */
  onStep: (plugin: Plugin, step: PluginStep) => void;
}) {
  // An `opening` given from the start (`?plugin=<name>`) opens its quick look at once.
  const [openName, setOpenName] = useState(opening?.name);
  const [panelOpen, setPanelOpen] = useState(opening !== undefined);
  const [needed, setNeeded] = useState<string[]>(opening?.needed ?? []);
  const [lastOpening, setLastOpening] = useState(opening);
  if (opening !== lastOpening) {
    // Adjusted while rendering, as React advises for state that follows a prop.
    setLastOpening(opening);
    if (opening) {
      setOpenName(opening.name);
      setNeeded(opening.needed);
      setPanelOpen(true);
    }
  }
  const opened = plugins.find(({ name }) => name === openName);

  return (
    <>
      <WaitingOnPluginsStrip plugins={waitingOnPlugins(plugins)} />
      <div role="table" aria-label="Plugins" className="border-t border-line text-sm">
        <PluginTableHead />
        {plugins.map((plugin) => (
          <PluginRow
            key={plugin.name}
            plugin={plugin}
            open={panelOpen && plugin.name === openName}
            onOpen={() => {
              setOpenName(plugin.name);
              setNeeded([]);
              setPanelOpen(true);
            }}
            onStep={(step) => {
              onStep(plugin, step);
            }}
          />
        ))}
      </div>
      <FloatingPanel
        open={panelOpen && opened !== undefined}
        onClose={() => {
          setPanelOpen(false);
        }}
        label={`Details for ${opened?.displayName ?? 'plugin'}`}
        title="Plugin"
        closeLabel="Close details"
      >
        {opened && (
          <PluginDetails
            plugin={opened}
            plugins={plugins}
            mayRunCommands={mayRunCommands}
            needed={needed}
            onOpen={(name) => {
              setOpenName(name);
              setNeeded([]);
            }}
            onStep={onStep}
          />
        )}
      </FloatingPanel>
    </>
  );
}
