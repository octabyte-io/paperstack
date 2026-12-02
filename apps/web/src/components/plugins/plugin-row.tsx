'use client';

import { ListRow } from '@paperstack/ui/components/list-row';
import { Pill } from '@paperstack/ui/components/pill';
import { cn } from '@paperstack/ui/lib/cn';
import Link from 'next/link';
import {
  missingSettings,
  needsSettings,
  officialBadge,
  type Plugin,
  pluginPageAddress,
  scopeCountLabel,
  scopeSentences,
  statePill,
  strongOf,
  waitsOnPlugins,
} from '@/plugin-list';
import { type PluginStep, pluginSteps } from '@/plugin-steps';
import { PluginMenu } from './plugin-menu';
import { PluginNeedsHints } from './plugin-needs-hints';

/** The table's grid: name and description, version and scopes (from `md`), state, ⋯ menu. */
export const pluginColumns =
  'grid items-center gap-x-3 grid-cols-[minmax(0,1fr)_auto_2rem] md:grid-cols-[minmax(0,1fr)_90px_110px_150px_2rem]';

/** A plugin's scope count, with how many are strong in a warning pill naming them on hover. */
function ScopeCount({ scopes }: { scopes: Plugin['scopes'] }) {
  const strong = strongOf(scopes);
  return (
    <>
      {scopeCountLabel(scopes.length)}
      {strong.length > 0 && (
        <>
          {' '}
          <Pill tone="warning" title={scopeSentences(strong)}>
            {`${String(strong.length)} strong`}
          </Pill>
        </>
      )}
    </>
  );
}

/**
 * One plugin in the table: its display name with its official badge, and description (under them
 * what it needs and what needs it), version, state pill (under a "Needs
 * settings" one, the settings to fill in), scope count
 * with the strong ones marked, and its ⋯ menu of the steps its state allows; on a phone the version and scopes sit under the
 * name. Its name links to its page; clicking elsewhere on the row, or Enter on it, opens its quick
 * look.
 */
export function PluginRow({
  plugin,
  open,
  onOpen,
  onStep,
}: {
  plugin: Plugin;
  /** Whether its details are the ones shown in the panel. */
  open: boolean;
  onOpen: () => void;
  /** A step picked in its ⋯ menu. */
  onStep: (step: PluginStep) => void;
}) {
  const pill = statePill(plugin);
  const badge = officialBadge(plugin);
  const strong = strongOf(plugin.scopes);
  const missingLabels = missingSettings(plugin)
    .map(({ label }) => label)
    .join(', ');
  return (
    <ListRow
      id={`plugin-${plugin.name}`}
      data-plugin={plugin.name}
      open={open}
      onOpen={onOpen}
      className={pluginColumns}
    >
      <span role="cell" className="min-w-0">
        <span className="flex min-w-0 items-center gap-2">
          <Link
            href={pluginPageAddress(plugin.name)}
            title={plugin.displayName}
            className="truncate rounded-sm font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent/50"
            onClick={(event) => {
              // The name opens its page (Ctrl/Cmd-click a new tab), never the panel too.
              event.stopPropagation();
            }}
          >
            {plugin.displayName}
          </Link>
          {badge && (
            <span className="shrink-0">
              <Pill tone={badge.tone}>{badge.label}</Pill>
            </span>
          )}
        </span>
        {plugin.description && (
          <span className="block truncate text-xs text-ink-2" title={plugin.description}>
            {plugin.description}
          </span>
        )}
        <PluginNeedsHints plugin={plugin} />
        <span className="mt-0.5 block text-xs text-ink-3 md:hidden">
          {plugin.version} · {scopeCountLabel(plugin.scopes.length)}
          {strong.length > 0 && ` · ${String(strong.length)} strong`}
        </span>
      </span>
      <span role="cell" className="hidden font-mono text-xs text-ink-2 md:block">
        {plugin.version}
      </span>
      <span role="cell" className="min-w-0">
        {waitsOnPlugins(plugin) ? (
          // Its needs can be long: cut to the column, all of them on hover.
          <Pill tone={pill.tone} title={pill.label}>
            <span className="max-w-40 truncate md:max-w-23.5">{pill.label}</span>
          </Pill>
        ) : (
          <Pill tone={pill.tone}>{pill.label}</Pill>
        )}
        {needsSettings(plugin) && (
          <span className="mt-0.5 block truncate text-xs text-ink-2" title={missingLabels}>
            {missingLabels}
          </span>
        )}
      </span>
      <span
        role="cell"
        className={cn(
          'hidden items-center gap-1.5 md:flex',
          plugin.scopes.length === 0 ? 'text-ink-3' : 'text-ink-2',
        )}
      >
        <ScopeCount scopes={plugin.scopes} />
      </span>
      <span role="cell" className="flex justify-end">
        <PluginMenu
          name={plugin.displayName}
          steps={pluginSteps(plugin)}
          onStep={onStep}
          onDetails={onOpen}
        />
      </span>
    </ListRow>
  );
}
