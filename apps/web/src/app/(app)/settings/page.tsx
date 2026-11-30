import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { NoAccess } from '@/components/no-access';
import { mayOpenSettings } from '@/settings-sections';
import { getSignedIn } from '@/signed-in';

export const metadata: Metadata = { title: 'Settings · PaperStack' };

// The Settings hub, for a role with `organization.editSettings`: it leads straight to its first
// section, Organization. Anyone else gets the "no access" screen here, at this address.
export default async function SettingsPage() {
  const signedIn = await getSignedIn();
  if (mayOpenSettings(signedIn, 'organization')) redirect('/settings/organization');
  return (
    <AppFrame signedIn={signedIn} current="settings">
      <NoAccess />
    </AppFrame>
  );
}
