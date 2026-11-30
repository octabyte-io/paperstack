import { buttonVariants } from '@paperstack/ui/components/button';
import { PageBody } from '@paperstack/ui/components/page-body';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { SingleCardShell } from '@paperstack/ui/components/single-card-shell';
import { Activity } from 'lucide-react';

/** Says web can't reach the api, and points to the status page. Reloading tries again. */
export function ServerUnreachable() {
  return (
    <SingleCardShell>
      <PageHeader
        title="PaperStack can't reach its server right now"
        description="Reload this page to try again."
      />
      <PageBody>
        <p className="text-sm text-ink-2">
          If this keeps happening, check that the api is running.
        </p>
        <a href="/status" className={buttonVariants({ size: 'sm' })}>
          <Activity strokeWidth={1.75} />
          System status
        </a>
      </PageBody>
    </SingleCardShell>
  );
}
