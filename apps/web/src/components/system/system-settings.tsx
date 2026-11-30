import { buttonVariants } from '@paperstack/ui/components/button';
import { LabelledSection } from '@paperstack/ui/components/labelled-section';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { RefreshCw } from 'lucide-react';
import { StackStatusList, StackStatusSummary } from '@/components/stack-status-list';
import type { StackStatus } from '@/stack-status';
import { type SystemQueues, thingsThatNeedYou } from '@/system-queues';
import { MonitoringSection } from './monitoring-section';
import { SystemWork } from './system-work';

/** The header of Settings → System: a snapshot, checked again by reloading. */
function SystemHeader() {
  return (
    <PageHeader
      trail={['Settings']}
      title="System"
      description="How this install is doing right now. Reload to check again."
      actions={
        <a href="/settings/system" className={buttonVariants({ size: 'sm' })}>
          <RefreshCw strokeWidth={1.75} />
          Check again
        </a>
      }
    />
  );
}

/**
 * Settings → System as loaded, for the Owner and Admins: the "things need you" box when something
 * is wrong, the Status rows of each part of the stack, the Error reports section with the Metrics
 * line, and the Background work table. Counts are the moment the page loaded; nothing refreshes by
 * itself.
 */
export function SystemSettings({ stack, queues }: { stack: StackStatus; queues: SystemQueues }) {
  return (
    <>
      <SystemHeader />
      <SystemWork things={thingsThatNeedYou(stack, queues)} queues={queues}>
        <LabelledSection title="Status" help="Whether each part of PaperStack answers.">
          <div className="space-y-3">
            <StackStatusSummary stack={stack} />
            <StackStatusList stack={stack} />
          </div>
        </LabelledSection>
        <MonitoringSection errorReports={queues.errorReports} metrics={queues.metrics} />
      </SystemWork>
    </>
  );
}
