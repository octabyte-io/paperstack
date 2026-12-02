import { Button } from '@paperstack/ui/components/button';
import { cn } from '@paperstack/ui/lib/cn';
import { Check, X } from 'lucide-react';
import { needLabel, type Plugin } from '@/plugin-list';
import { needsOf, type NeedStanding } from '@/plugin-needs';
import { type PluginStep, pluginSteps } from '@/plugin-steps';
import { PluginLink, type PluginOpening } from './plugin-needs-facts';

/** What a need's line says to do, and the step that fixes it when the page can take it. */
function fixOf({ need, unmet, found, pill }: NeedStanding): { hint: string; step?: PluginStep } {
  const can = (step: PluginStep) => (found && pluginSteps(found).includes(step) ? step : undefined);
  switch (unmet?.problem) {
    case undefined:
      return { hint: pill.label };
    case 'missing':
      return {
        hint: `Not in the plugins folder. Add ${need.displayName} there, then restart PaperStack.`,
      };
    case 'wrong_version':
      return {
        hint: `${unmet.version} is here. Put a version that fits ${need.range} in the plugins folder, then restart PaperStack.`,
      };
    case 'not_installed':
      return { hint: 'Not installed yet.', step: can('install') };
    case 'off':
      return { hint: 'Installed but off.', step: can('enable') };
    case 'held_off':
      return { hint: 'On, but held off: open it to see why.' };
  }
}

/** The words of each fix's button, after which the needed plugin's name. */
const fixWords: Partial<Record<PluginStep, string>> = { install: 'Install', enable: 'Turn on' };

/** One line of the checklist: ticked or crossed, the need (a link), what to do, and its fix. */
function NeedCheck({
  standing,
  opening,
  onStep,
}: {
  standing: NeedStanding;
  opening: PluginOpening;
  onStep: (plugin: Plugin, step: PluginStep) => void;
}) {
  const { need, unmet, found } = standing;
  const { hint, step } = fixOf(standing);
  const Icon = unmet ? X : Check;
  return (
    <li className="flex items-start gap-2 px-3 py-2">
      <Icon
        role="img"
        aria-label={unmet ? 'Not met' : 'Met'}
        className={cn('mt-0.5 size-4 shrink-0', unmet ? 'text-danger' : 'text-success')}
      />
      <div className="min-w-0 flex-1">
        <p>
          <PluginLink name={need.name} found={found !== undefined} {...opening}>
            {needLabel(need)}
          </PluginLink>
        </p>
        <p className="text-xs text-ink-2">{hint}</p>
        {found && step && (
          <Button
            size="sm"
            className="mt-1.5"
            onClick={() => {
              onStep(found, step);
            }}
          >
            {`${fixWords[step] ?? ''} ${need.displayName}`}
          </Button>
        )}
      </div>
    </li>
  );
}

/**
 * The "Ready to run?" checklist at the top of the details of a plugin that needs others: each
 * plugin it needs, ticked when it runs here and crossed when not, saying what to do; a one-click fix
 * where the page can take it (Install for one not installed, Turn on for one that is off, each
 * through its normal pop-up, `onStep`), else what to do in the plugins folder. Each need's name
 * opens its details (`onOpen`) or links to its page (`addressOf`). Nothing for a plugin that needs
 * none.
 */
export function ReadyToRun({
  plugin,
  plugins,
  onStep,
  ...opening
}: PluginOpening & {
  plugin: Plugin;
  /** Every plugin listed, to find the ones it needs. */
  plugins: readonly Plugin[];
  /** A fix picked: `step` with needed plugin `plugin`. */
  onStep: (plugin: Plugin, step: PluginStep) => void;
}) {
  const needs = needsOf(plugin, plugins);
  if (needs.length === 0) return null;
  const ready = needs.filter(({ unmet }) => !unmet).length;
  return (
    <section
      aria-label="Ready to run?"
      className="mb-4 rounded-panel border border-line bg-surface"
    >
      <h3 className="flex items-center justify-between gap-2 border-b border-line px-3 py-2 text-sm font-semibold">
        Ready to run?
        <span
          className={cn(
            'text-xs font-medium',
            ready < needs.length ? 'text-warning' : 'text-success',
          )}
        >
          {`${String(ready)} of ${String(needs.length)} ready`}
        </span>
      </h3>
      <ul className="divide-y divide-line text-sm">
        {needs.map((standing) => (
          <NeedCheck
            key={standing.need.name}
            standing={standing}
            opening={opening}
            onStep={onStep}
          />
        ))}
      </ul>
      {plugin.state === 'enabled' && ready < needs.length && (
        <p className="border-t border-line px-3 py-2 text-xs text-ink-2">
          It is on but held off, and comes back by itself once everything above is ticked.
        </p>
      )}
    </section>
  );
}
