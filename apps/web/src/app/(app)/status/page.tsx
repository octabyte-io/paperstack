import { buttonVariants } from '@paperstack/ui/components/button';
import { PageBody } from '@paperstack/ui/components/page-body';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { RefreshCw } from 'lucide-react';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { AppFrame } from '@/components/app-frame';
import { PageFooter } from '@/components/site-footer';
import { StackStatusList, StackStatusSummary } from '@/components/stack-status-list';
import { TellAnAdmin } from '@/components/system/tell-an-admin';
import { requestIdOnly } from '@/request-id';
import { settings } from '@/settings';
import { mayOpenSettings } from '@/settings-sections';
import { checkStack } from '@/stack-status';
import { whoIsLooking } from '@/status-visitor';

export const metadata: Metadata = { title: 'Status · PaperStack' };

// The open status page: anyone may open it, signed out, before setup and while the api or the
// database is down. A signed-in Owner or Admin is sent on to Settings → System, which shows the
// same rows and more; everyone else stays, and a signed-in person is told whom to tell.
export default async function StatusPage() {
  // Render on every request: reloading the page re-checks the stack.
  await connection();
  const [stack, looking] = await Promise.all([
    checkStack(settings().API_INTERNAL_URL, requestIdOnly(await headers())),
    whoIsLooking(),
  ]);
  if (mayOpenSettings(looking, 'system')) redirect('/settings/system');

  return (
    <AppFrame>
      <PageHeader
        trail={['Settings']}
        title="System status"
        description="Reload the page to check again."
        actions={
          <a href="/status" className={buttonVariants({ size: 'sm' })}>
            <RefreshCw strokeWidth={1.75} />
            Check again
          </a>
        }
      />
      <PageBody>
        <StackStatusSummary stack={stack} />
        <StackStatusList stack={stack} />
        {looking && <TellAnAdmin organization={looking.organization.name} />}
      </PageBody>
      <PageFooter />
    </AppFrame>
  );
}
