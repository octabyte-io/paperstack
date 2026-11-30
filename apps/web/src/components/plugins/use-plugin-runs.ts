'use client';

import { useEffect, useState } from 'react';
import { isLive, loadPluginRuns, noRuns, type PluginJobRun } from '@/plugin-commands';
import { withRun } from '@/plugin-job-runs';

/**
 * Plugin `name`'s job runs for its page, read as it opens and as a run turns live or ends, then
 * every `refreshMs` while one is live; with the viewer's clock as they were read (`now`, unset
 * until then) and `put`, which shows a run a click just answered at once. An answer arriving after
 * the page closed is dropped.
 */
export function usePluginRuns(name: string, refreshMs: number) {
  const [runs, setRuns] = useState(noRuns);
  const [now, setNow] = useState<Date>();
  const anyLive = runs.liveRuns.length > 0 || runs.commandRuns.some(isLive);

  useEffect(() => {
    let open = true;
    const read = () =>
      loadPluginRuns(name).then((found) => {
        if (!open) return;
        setRuns(found);
        setNow(new Date());
      });
    void read();
    const timer = anyLive ? setInterval(() => void read(), refreshMs) : undefined;
    return () => {
      open = false;
      clearInterval(timer);
    };
  }, [name, anyLive, refreshMs]);

  const put = (run: PluginJobRun) => {
    setRuns((shown) => withRun(shown, run));
  };
  return { runs, now, put };
}
