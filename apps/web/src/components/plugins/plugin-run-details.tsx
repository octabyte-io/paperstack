'use client';

import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { Fact, Facts } from '@paperstack/ui/components/facts';
import { Pill } from '@paperstack/ui/components/pill';
import { useEffect, useState } from 'react';
import { TeamMoment as Moment } from '@/components/team/membership-facts';
import { formatNumber } from '@/number-format';
import type { PluginJobRun } from '@/plugin-commands';
import { countsLine, endedWhy, runStatePills, startedHowWords } from '@/plugin-job-runs';
import type { Plugin } from '@/plugin-list';
import {
  failedItemsCsvPath,
  loadRunDetails,
  mayRetry,
  type PluginJobRunDetails,
  retryRun,
} from '@/plugin-run-details';
import { DetailsPart } from './details-part';

/**
 * A job run's details, in its own floating panel over its plugin's page: its facts (job, how it
 * started, who started it, state, counts, start and end), why it ended early if it did, and its
 * failed items with their errors (the first 100, with "Download all as CSV"). For a run that ended
 * with failed items, "Try the failed ones again" while the plugin is on; the new run a retry
 * started is handed to `onRetried`.
 */
export function PluginRunDetails({
  plugin,
  run,
  onRetried,
}: {
  plugin: Plugin;
  run: PluginJobRun;
  onRetried: (run: PluginJobRun) => void;
}) {
  const [details, setDetails] = useState<PluginJobRunDetails>();
  const [retrying, setRetrying] = useState(false);
  const [problem, setProblem] = useState<string>();
  const why = endedWhy(run);

  useEffect(() => {
    let open = true;
    void loadRunDetails(plugin.name, run.id).then((found) => {
      if (open) setDetails(found);
    });
    return () => {
      open = false;
    };
  }, [plugin.name, run.id, run.state, run.failedCount]);

  const retry = async () => {
    setRetrying(true);
    const outcome = await retryRun(plugin.name, run.id);
    setRetrying(false);
    if ('problem' in outcome) setProblem(outcome.problem);
    else onRetried(outcome.run);
  };

  const failedItems = details?.id === run.id ? details.failedItems : [];
  return (
    <>
      <div className="pt-3 pb-4">
        <h2 className="text-lg font-semibold">{run.jobLabel}</h2>
        <p className="mt-1 text-sm text-ink-2">{plugin.displayName}</p>
      </div>
      <Facts>
        <Fact name="State">
          <Pill tone={runStatePills[run.state].tone}>{runStatePills[run.state].label}</Pill>
        </Fact>
        {why && <Fact name="Why it ended">{why}</Fact>}
        <Fact name="How it started">
          {run.startedHow === 'retry'
            ? 'Retry of an earlier run'
            : startedHowWords(run, plugin.commands)}
        </Fact>
        <Fact name="Started by">{run.startedBy?.name ?? 'The plugin'}</Fact>
        <Fact name="Items">{countsLine(run)}</Fact>
        <Fact name="Started">
          <Moment at={run.startedAt ?? run.createdAt} />
        </Fact>
        {run.endedAt && (
          <Fact name="Ended">
            <Moment at={run.endedAt} />
          </Fact>
        )}
      </Facts>
      {run.failedCount > 0 && (
        <DetailsPart title="Failed items">
          <ul className="divide-y divide-line rounded-ctl border border-line bg-surface text-sm">
            {failedItems.map(({ item, error }) => (
              <li key={item} className="px-3 py-2">
                <span className="block font-mono text-xs break-all">{item}</span>
                {error && <span className="mt-0.5 block text-xs text-ink-3">{error}</span>}
              </li>
            ))}
          </ul>
          {run.failedCount > failedItems.length && failedItems.length > 0 && (
            <p className="mt-1.5 text-xs text-ink-3">
              Showing the first {formatNumber(failedItems.length)} of{' '}
              {formatNumber(run.failedCount)}.
            </p>
          )}
          <a
            href={failedItemsCsvPath(plugin.name, run.id)}
            download
            className={`mt-2 ${buttonVariants({ variant: 'ghost', size: 'sm' })}`}
          >
            Download all as CSV
          </a>
        </DetailsPart>
      )}
      {mayRetry(run) && (
        <div className="mt-5">
          {plugin.state === 'enabled' ? (
            <Button
              variant="primary"
              disabled={retrying}
              onClick={() => {
                void retry();
              }}
            >
              Try the failed ones again
            </Button>
          ) : (
            <p className="text-sm text-ink-3">Turn the plugin on to try the failed ones again.</p>
          )}
          {problem && (
            <p role="alert" className="mt-1.5 text-xs text-danger">
              {problem}
            </p>
          )}
        </div>
      )}
    </>
  );
}
