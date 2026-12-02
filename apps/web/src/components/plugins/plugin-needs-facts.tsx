import { Fact } from '@paperstack/ui/components/facts';
import { Pill } from '@paperstack/ui/components/pill';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Plugin } from '@/plugin-list';
import { dependentsOf, needsOf, type StandingPill } from '@/plugin-needs';

/** How a link to a plugin looks. */
const linkClass =
  'rounded-sm font-medium text-accent underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent/50';

/**
 * Where a plugin's name leads: its own details in the panel (`onOpen`), or its page at the address
 * `addressOf` gives its name.
 */
export interface PluginOpening {
  onOpen: (name: string) => void;
  addressOf?: ((name: string) => string) | undefined;
}

/**
 * Plugin `name`'s name (`children`), a link to its page when `addressOf` gives one, else a button
 * opening its details (`onOpen`); just its name when it isn't in the plugins folder (`found` false).
 */
export function PluginLink({
  name,
  found,
  onOpen,
  addressOf,
  children,
}: PluginOpening & { name: string; found: boolean; children: ReactNode }) {
  if (!found) {
    return (
      <span data-name className="font-medium">
        {children}
      </span>
    );
  }
  if (addressOf) {
    return (
      <Link href={addressOf(name)} className={linkClass}>
        {children}
      </Link>
    );
  }
  return (
    <button
      type="button"
      onClick={() => {
        onOpen(name);
      }}
      className={linkClass}
    >
      {children}
    </button>
  );
}

/** One line of a Requires or Needed by list: the plugin's name, `extra`, and its state pill. */
function StandingLine({
  name,
  displayName,
  found,
  pill,
  extra,
  opening,
}: {
  name: string;
  displayName: string;
  found: boolean;
  pill: StandingPill;
  extra?: ReactNode;
  opening: PluginOpening;
}) {
  return (
    <li className="flex flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5">
      <PluginLink name={name} found={found} {...opening}>
        {displayName}
      </PluginLink>
      {extra}
      <Pill tone={pill.tone}>{pill.label}</Pill>
    </li>
  );
}

/**
 * The Requires and Needed by lines of a plugin's facts: each plugin it needs with the versions that
 * will do, and each installed plugin that needs it, by name (a link to its details, `onOpen`, or to
 * its page, `addressOf`) with a pill saying where it stands. Nothing for a plugin that needs none
 * and none needs.
 */
export function PluginNeedsFacts({
  plugin,
  plugins,
  ...opening
}: PluginOpening & {
  plugin: Plugin;
  /** Every plugin listed, to find the ones named. */
  plugins: readonly Plugin[];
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
                name={need.name}
                displayName={need.displayName}
                found={found !== undefined}
                pill={pill}
                extra={<span className="font-mono text-xs text-ink-3">{need.range}</span>}
                opening={opening}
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
                name={dependent.name}
                displayName={dependent.displayName}
                found={found !== undefined}
                pill={pill}
                opening={opening}
              />
            ))}
          </ul>
        </Fact>
      )}
    </>
  );
}
