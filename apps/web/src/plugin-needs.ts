import type { PillTone } from '@paperstack/ui/components/pill';
import { type Plugin, runsNow } from '@/plugin-list';
import type { components } from '@/lib/api/schema.gen';

// Where the plugins a plugin needs, and those that need it, stand, as its details on Settings →
// Plugins show them (see the glossary's Needed plugin and Dependent plugin). The api judges
// whether a need is met; the web only words what it answers.

/** A plugin `plugin`'s manifest needs, with the versions of it that will do. */
type RequiredPlugin = components['schemas']['RequiredPlugin'];

/** A need of a plugin that isn't met, and why not. */
type UnmetNeed = components['schemas']['UnmetPluginNeed'];

/** An installed plugin that needs another, on or off. */
type DependentPlugin = components['schemas']['DependentPlugin'];

/** A short pill saying where a plugin stands: "On · 1.3.0", "Off", "Not in folder". */
export interface StandingPill {
  label: string;
  tone: PillTone;
}

/** "On · 1.3.0": the version taken in, else the folder's. */
const onPill = (plugin: Plugin | undefined): StandingPill => ({
  label: `On · ${plugin?.installed?.version ?? plugin?.version ?? ''}`.trim(),
  tone: 'success',
});

/** How each unmet need's pill reads. */
const unmetPills: Record<UnmetNeed['problem'], (need: UnmetNeed) => StandingPill> = {
  missing: () => ({ label: 'Not in folder', tone: 'danger' }),
  wrong_version: ({ version }) => ({ label: `${version} is here`, tone: 'danger' }),
  not_installed: () => ({ label: 'Not installed', tone: 'warning' }),
  off: () => ({ label: 'Off', tone: 'warning' }),
  held_off: () => ({ label: 'Held off', tone: 'warning' }),
};

/** One plugin a plugin needs, as its details show it. */
export interface NeedStanding {
  need: RequiredPlugin;
  /** Why it isn't met; none when it is. */
  unmet: UnmetNeed | undefined;
  /** The needed plugin in the plugins folder; none when it isn't there. */
  found: Plugin | undefined;
  pill: StandingPill;
}

/** Where each plugin `plugin` needs stands, in its manifest's order, found in `plugins`. */
export function needsOf(plugin: Plugin, plugins: readonly Plugin[]): NeedStanding[] {
  return plugin.requires.map((need) => {
    const unmet = plugin.unmetNeeds.find(({ name }) => name === need.name);
    const found = plugins.find(({ name }) => name === need.name);
    return { need, unmet, found, pill: unmet ? unmetPills[unmet.problem](unmet) : onPill(found) };
  });
}

/** One installed plugin that needs `plugin`, as its details show it. */
export interface DependentStanding {
  dependent: DependentPlugin;
  found: Plugin | undefined;
  pill: StandingPill;
}

/** Where each installed plugin that needs `plugin` stands ("On · 1.4.0", "Held off", "Off"). */
export function dependentsOf(plugin: Plugin, plugins: readonly Plugin[]): DependentStanding[] {
  return plugin.neededBy.map((dependent) => {
    const found = plugins.find(({ name }) => name === dependent.name);
    const pill: StandingPill = !dependent.enabled
      ? { label: 'Off', tone: 'neutral' }
      : !found || runsNow(found)
        ? onPill(found)
        : { label: 'Held off', tone: 'warning' };
    return { dependent, found, pill };
  });
}
