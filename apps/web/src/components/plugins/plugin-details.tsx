'use client';

import { buttonVariants } from '@paperstack/ui/components/button';
import { Fact, Facts } from '@paperstack/ui/components/facts';
import { Pill } from '@paperstack/ui/components/pill';
import { ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
import { lastRunLine } from '@/plugin-commands';
import {
  missingSettings,
  officialBadge,
  type Plugin,
  pluginPageAddress,
  statePill,
} from '@/plugin-list';
import type { PluginStep } from '@/plugin-steps';
import { DetailsPart } from './details-part';
import { PluginProblems } from './plugin-detail-parts';
import { PluginNeedsFacts } from './plugin-needs-facts';
import { PluginNextStep } from './plugin-next-step';
import { usePluginRuns } from './use-plugin-runs';

/**
 * Whether an installed plugin's settings are complete: "Complete", or the required ones still
 * empty (its own, and the `needed` ones a refused turn-on named) with a link to fill them in on its
 * page's Settings tab.
 */
function SettingsFact({ plugin, needed }: { plugin: Plugin; needed: readonly string[] }) {
  const missing = missingSettings(plugin);
  const keys = [...new Set([...missing.map(({ key }) => key), ...needed])];
  return (
    <Fact name="Settings">
      {keys.length === 0 ? (
        'Complete'
      ) : (
        <>
          {missing.length > 0
            ? `${missing.map(({ label }) => label).join(', ')} empty`
            : 'Not complete'}
          {' · '}
          <Link
            href={pluginPageAddress(plugin.name, { tab: 'settings', needs: keys })}
            className="font-medium text-accent underline-offset-2 hover:underline"
          >
            Fill in
          </Link>
        </>
      )}
    </Fact>
  );
}

/** A plugin's last job run in a line, once its runs are read (again while one is live). */
function LastJobRun({ name }: { name: string }) {
  const { runs, now } = usePluginRuns(name, 5000);
  if (!now) return null;
  return <Fact name="Last job run">{lastRunLine(runs, now)}</Fact>;
}

/**
 * A plugin's quick look in the floating panel: its name with its official badge, its version and
 * its description cut to four lines; Open details, a link to its page, with its next-step button
 * beside it (handed to `onStep`, which opens the same pop-ups as the ⋯ menu); then at a glance its
 * state, the plugins it needs and that need it (each opening its own details, `onOpen`), once
 * installed whether its settings are complete (with the `needed` ones a refused turn-on named) and,
 * for one who may run its commands (`mayRunCommands`), its last job run; and its problems, since
 * they stop it from running. Everything else is on its page.
 */
export function PluginDetails({
  plugin,
  plugins = [plugin],
  mayRunCommands,
  needed = [],
  onOpen,
  onStep,
}: {
  plugin: Plugin;
  /** Every plugin listed, to find the ones it needs and that need it. */
  plugins?: readonly Plugin[];
  mayRunCommands: boolean;
  /** Opens the details of the plugin named `name`, from a link to it. */
  onOpen?: (name: string) => void;
  /** A step picked on its next-step button. */
  onStep?: (plugin: Plugin, step: PluginStep) => void;
  /** Settings a refused turn-on named as needed before it can be turned on. */
  needed?: readonly string[];
}) {
  const badge = officialBadge(plugin);
  const pill = statePill(plugin);
  return (
    <>
      <div className="pt-3 pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">{plugin.displayName}</h2>
          {badge && <Pill tone={badge.tone}>{badge.label}</Pill>}
        </div>
        <p className="mt-0.5 text-xs text-ink-3">Version {plugin.version}</p>
        {plugin.description && (
          <p className="mt-2 line-clamp-4 text-sm text-ink-2" title={plugin.description}>
            {plugin.description}
          </p>
        )}
        <div className="mt-4 flex items-center gap-2">
          <Link
            href={pluginPageAddress(plugin.name)}
            className={buttonVariants({ variant: 'primary', className: 'flex-1' })}
          >
            Open details
            <ArrowUpRight aria-hidden />
          </Link>
          <PluginNextStep
            plugin={plugin}
            secondary
            onStep={(step) => {
              onStep?.(plugin, step);
            }}
          />
        </div>
      </div>
      <DetailsPart title="At a glance">
        <Facts>
          <Fact name="State">
            <Pill tone={pill.tone}>{pill.label}</Pill>
          </Fact>
          <PluginNeedsFacts
            plugin={plugin}
            plugins={plugins}
            onOpen={(name) => {
              onOpen?.(name);
            }}
          />
          {plugin.installed !== null && <SettingsFact plugin={plugin} needed={needed} />}
          {plugin.installed !== null && mayRunCommands && (
            <LastJobRun key={plugin.name} name={plugin.name} />
          )}
        </Facts>
      </DetailsPart>
      <PluginProblems problems={plugin.problems} />
    </>
  );
}
