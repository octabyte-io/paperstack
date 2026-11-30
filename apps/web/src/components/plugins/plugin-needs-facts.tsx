import { Fact } from '@paperstack/ui/components/facts';
import { Pill } from '@paperstack/ui/components/pill';
import type { ReactNode } from 'react';
import type { Plugin } from '@/plugin-list';
import { dependentsOf, needsOf, type StandingPill } from '@/plugin-needs';

/**
 * A plugin's name that opens its own details (`onOpen`); just its name when it isn't in the plugins
 * folder (`found` false).
 */
export function PluginLink({
  found,
  onOpen,
  children,
}: {
  found: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  if (!found) {
    return (
      <span data-name className="font-medium">
        {children}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      className="rounded-sm font-medium text-accent underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent/50"
    >
      {children}
    </button>
  );
}

/** One line of a Requires or Needed by list: the plugin's name, `extra`, and its state pill. */
function StandingLine({
  name,
  found,
  pill,
  extra,
  onOpen,
}: {
  name: string;
  found: boolean;
  pill: StandingPill;
  extra?: ReactNode;
  onOpen: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5">
      <PluginLink found={found} onOpen={onOpen}>
        {name}
      </PluginLink>
      {extra}
      <Pill tone={pill.tone}>{pill.label}</Pill>
    </li>
  );
}

/**
 * The Requires and Needed by lines of a plugin's facts: each plugin it needs with the versions that
 * will do, and each installed plugin that needs it, by name (a link to its details, `onOpen`) with
 * a pill saying where it stands. Nothing for a plugin that needs none and none needs.
 */
export function PluginNeedsFacts({
  plugin,
  plugins,
  onOpen,
}: {
  plugin: Plugin;
  /** Every plugin listed, to find the ones named. */
  plugins: readonly Plugin[];
  onOpen: (name: string) => void;
}) {
  const needs = needsOf(plugin, plugins);
  const dependents = dependentsOf(plugin, plugins);
  return (
    <>
      {needs.length > 0 && (
        <Fact name="Requires">
          <ul aria-label="Requires" className="space-y-1">
            {needs.map(({ need, found, pill }) => (
              <StandingLine
                key={need.name}
                name={need.displayName}
                found={found !== undefined}
                pill={pill}
                extra={<span className="font-mono text-xs text-ink-3">{need.range}</span>}
                onOpen={() => {
                  onOpen(need.name);
                }}
              />
            ))}
          </ul>
        </Fact>
      )}
      {dependents.length > 0 && (
        <Fact name="Needed by">
          <ul aria-label="Needed by" className="space-y-1">
            {dependents.map(({ dependent, found, pill }) => (
              <StandingLine
                key={dependent.name}
                name={dependent.displayName}
                found={found !== undefined}
                pill={pill}
                onOpen={() => {
                  onOpen(dependent.name);
                }}
              />
            ))}
          </ul>
        </Fact>
      )}
    </>
  );
}
