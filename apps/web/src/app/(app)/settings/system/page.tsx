import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { AppFrame } from '@/components/app-frame';
import { NoAccess } from '@/components/no-access';
import { PageLoadFailed } from '@/components/page-load-failed';
import { SystemSettings } from '@/components/system/system-settings';
import { loadIfAllowed } from '@/page-load';
import { requestIdOnly } from '@/request-id';
import { settings } from '@/settings';
import { mayOpenSettings } from '@/settings-sections';
import { signInAddress } from '@/sign-in-address';
import { getSignedIn } from '@/signed-in';
import { checkStack } from '@/stack-status';
import { loadSystemQueues } from '@/system-queues';

export const metadata: Metadata = { title: 'System · PaperStack' };

// How the install is doing right now, for a role with `system.view` (Owner and Admin): checked
// afresh on every request, so reloading checks again. Anyone else gets the "no access" screen
// here, at this address. The api has the last word: a role changed meanwhile gets `403
// not_allowed`, and the same screen. The page gate only lets signed-in users here, so `signedIn`
// is always there.
export default async function SystemSettingsPage() {
  await connection();
  const signedIn = await getSignedIn();
  const allowed = mayOpenSettings(signedIn, 'system');
  const [page, stack] = await Promise.all([
    loadIfAllowed(allowed, loadSystemQueues),
    allowed
      ? checkStack(settings().API_INTERNAL_URL, requestIdOnly(await headers()))
      : Promise.resolve(undefined),
  ]);
  if (page.kind === 'signed-out' || !signedIn) redirect(signInAddress('/settings/system', true));
  return (
    <AppFrame signedIn={signedIn} current="settings" section="system">
      {page.kind === 'loaded' && stack ? (
        <SystemSettings stack={stack} queues={page.data} />
      ) : page.kind === 'not-allowed' ? (
        <NoAccess />
      ) : (
        <PageLoadFailed title="System" problem="The background work could not be loaded" />
      )}
    </AppFrame>
  );
}
