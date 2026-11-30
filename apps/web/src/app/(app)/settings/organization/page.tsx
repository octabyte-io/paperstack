import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { NoAccess } from '@/components/no-access';
import { OrganizationSettings } from '@/components/settings/organization-settings';
import { loadOrganizationSettings } from '@/organization-settings-data';
import { loadIfAllowed } from '@/page-load';
import { signInAddress } from '@/sign-in-address';
import { mayOpenSettings } from '@/settings-sections';
import { can, getSignedIn } from '@/signed-in';

export const metadata: Metadata = { title: 'Organization settings · PaperStack' };

// The organization's name, slug and logo, for a role with `organization.editSettings`, and the
// whole-organization export for one with `organization.export` (the Owner and Admins); anyone else
// gets the "no access" screen here, at this address. The api has the last word: a role changed
// meanwhile gets `403 not_allowed`, and the same screen. The page gate only lets signed-in users
// here, so `signedIn` is always there.
export default async function OrganizationSettingsPage() {
  const signedIn = await getSignedIn();
  const page = await loadIfAllowed(
    mayOpenSettings(signedIn, 'organization'),
    loadOrganizationSettings,
  );
  if (page.kind === 'signed-out' || !signedIn)
    redirect(signInAddress('/settings/organization', true));
  return (
    <AppFrame signedIn={signedIn} current="settings" section="organization">
      {page.kind === 'not-allowed' ? (
        <NoAccess />
      ) : (
        <OrganizationSettings
          organization={page.kind === 'loaded' ? page.data : 'failed'}
          mayExportOrganization={can(signedIn, 'organization.export')}
        />
      )}
    </AppFrame>
  );
}
