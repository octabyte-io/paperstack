import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { EmailSettings } from '@/components/email/email-settings';
import { NoAccess } from '@/components/no-access';
import { loadEmailPage } from '@/email-settings-data';
import { loadIfAllowed } from '@/page-load';
import { signInAddress } from '@/sign-in-address';
import { mayOpenSettings } from '@/settings-sections';
import { getSignedIn } from '@/signed-in';

export const metadata: Metadata = { title: 'Email settings · PaperStack' };

// Email settings are for a role with `email.sendTest`, the action the api's email endpoints name;
// anyone else gets the "no access" screen here, at this address. The api has the last word: a role
// changed meanwhile gets `403 not_allowed`, and the same screen. The page gate only lets signed-in
// users here, so `signedIn` is always there.
export default async function EmailSettingsPage() {
  const signedIn = await getSignedIn();
  const page = await loadIfAllowed(mayOpenSettings(signedIn, 'email'), loadEmailPage);
  if (page.kind === 'signed-out' || !signedIn) redirect(signInAddress('/settings/email', true));
  return (
    <AppFrame signedIn={signedIn} current="settings" section="email">
      {page.kind === 'loaded' ? (
        <EmailSettings page={page.data} ownEmail={signedIn.user.email} />
      ) : page.kind === 'not-allowed' ? (
        <NoAccess />
      ) : (
        <EmailSettings page="failed" ownEmail={signedIn.user.email} />
      )}
    </AppFrame>
  );
}
