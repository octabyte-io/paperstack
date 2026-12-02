import { PageHeader } from '@paperstack/ui/components/page-header';
import { Pill } from '@paperstack/ui/components/pill';
import { Puzzle } from 'lucide-react';
import Link from 'next/link';
import { officialBadge, type Plugin, statePill } from '@/plugin-list';
import { type PluginStep, pluginSteps } from '@/plugin-steps';
import { PluginMenu } from './plugin-menu';
import { PluginNextStep } from './plugin-next-step';

/** Where a plugin's page sits, as a path back to the plugins list: "Settings › Plugins". */
function PluginsTrail() {
  return (
    <>
      Settings ›{' '}
      <Link href="/settings/plugins" className="hover:text-ink hover:underline">
        Plugins
      </Link>
    </>
  );
}

/** The page of a plugin name no plugin in the plugins folder has. */
export function NoSuchPlugin({ name }: { name: string }) {
  return (
    <>
      <PageHeader trail={<PluginsTrail />} title="Plugin" />
      <p className="border-t border-line px-5 py-8 text-center text-sm text-ink-2">
        There’s no plugin named {name} here.{' '}
        <Link href="/settings/plugins" className="text-accent hover:underline">
          Back to Plugins
        </Link>
      </p>
    </>
  );
}

/**
 * The top of a plugin's page, under the path back to the plugins list: its icon, display name,
 * official badge and state pill, its version and the PaperStack versions it fits; then its
 * next-step button and its ⋯ menu of every step its state allows (Uninstall only there), each
 * handed to `onStep`. On a phone the buttons wrap under the name.
 */
export function PluginPageHeader({
  plugin,
  onStep,
}: {
  plugin: Plugin;
  onStep: (step: PluginStep) => void;
}) {
  const badge = officialBadge(plugin);
  const pill = statePill(plugin);
  const steps = pluginSteps(plugin);
  return (
    <div className="px-4 pt-4 pb-3 sm:px-5">
      <div className="mb-1.5 text-label text-ink-3">
        <PluginsTrail />
      </div>
      <header
        aria-label={plugin.displayName}
        className="flex flex-wrap items-start justify-between gap-3"
      >
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-panel bg-accent/10 text-accent">
            <Puzzle aria-hidden className="size-5" strokeWidth={1.75} />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h1 className="text-xl font-semibold tracking-tight wrap-anywhere">
                {plugin.displayName}
              </h1>
              {badge && <Pill tone={badge.tone}>{badge.label}</Pill>}
              <Pill tone={pill.tone}>{pill.label}</Pill>
            </div>
            <p className="mt-0.5 text-sm text-ink-2">
              {plugin.paperstack === null
                ? `Version ${plugin.version}`
                : `Version ${plugin.version} · fits PaperStack ${plugin.paperstack}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <PluginNextStep plugin={plugin} onStep={onStep} />
          {steps.length > 0 && (
            <PluginMenu name={plugin.displayName} steps={steps} onStep={onStep} size="header" />
          )}
        </div>
      </header>
    </div>
  );
}
