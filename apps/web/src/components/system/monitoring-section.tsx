import { LabelledSection } from '@paperstack/ui/components/labelled-section';
import { Activity, Bug } from 'lucide-react';
import type { SystemQueues } from '@/system-queues';

/**
 * "Error reports: Off" or "Error reports: On, sent to <host>": whether web, the api and the worker
 * send unexpected errors to the admin's own tracker (ADR 0127), and to which host.
 */
function ErrorReportsLine({ errorReports }: { errorReports: SystemQueues['errorReports'] }) {
  return (
    <p data-line="error-reports" className="flex items-start gap-3 text-sm">
      <Bug className="mt-0.5 size-4 shrink-0 text-ink-3" strokeWidth={1.75} />
      <span className="min-w-0 break-words">
        <span className="font-medium">Error reports: </span>
        {errorReports.on && errorReports.host !== null ? (
          <>On, sent to {errorReports.host}</>
        ) : (
          <>
            Off <span className="text-ink-3">· set </span>
            <code className="font-mono">SENTRY_DSN</code>
            <span className="text-ink-3"> to send them to your own tracker</span>
          </>
        )}
      </span>
    </p>
  );
}

/** What a report holds, and what it never holds (ADR 0127). */
const reportHolds =
  'A report holds the error, where in the code it happened, the request id and the route. It never holds document text, file names, titles, emails, IP addresses, cookies or user ids.';

/** "Metrics: Off" or "Metrics: On, port <n>": whether the api and the worker serve metrics. */
function MetricsLine({ metrics }: { metrics: SystemQueues['metrics'] }) {
  return (
    <p data-line="metrics" className="flex items-start gap-3 text-sm">
      <Activity className="mt-0.5 size-4 shrink-0 text-ink-3" strokeWidth={1.75} />
      <span className="min-w-0">
        <span className="font-medium">Metrics: </span>
        {metrics.on && metrics.port !== null ? (
          <>On, port {metrics.port}</>
        ) : (
          <>
            Off <span className="text-ink-3">· set </span>
            <code className="font-mono">METRICS_PORT</code>
            <span className="text-ink-3"> to serve them to your own Prometheus</span>
          </>
        )}
      </span>
    </p>
  );
}

/**
 * The monitoring section of Settings → System, titled "Error reports": what PaperStack hands the admin's own monitoring
 * tools: the error reports line with what a report holds, then the Metrics line.
 */
export function MonitoringSection({
  errorReports,
  metrics,
}: Pick<SystemQueues, 'errorReports' | 'metrics'>) {
  return (
    <LabelledSection
      title="Error reports"
      help="What PaperStack sends or serves to your own monitoring tools."
    >
      <div className="space-y-3">
        <div className="space-y-1">
          <ErrorReportsLine errorReports={errorReports} />
          <p data-line="report-holds" className="pl-7 text-xs text-ink-3">
            {reportHolds}
          </p>
        </div>
        <MetricsLine metrics={metrics} />
      </div>
    </LabelledSection>
  );
}
