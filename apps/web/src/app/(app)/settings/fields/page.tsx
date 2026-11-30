import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { FieldTable } from '@/components/fields/field-table';
import { NoAccess } from '@/components/no-access';
import { PageLoadFailed } from '@/components/page-load-failed';
import { loadFieldsPage } from '@/fields-page-data';
import { loadIfAllowed } from '@/page-load';
import { signInAddress } from '@/sign-in-address';
import { mayOpenSettings } from '@/settings-sections';
import { getSignedIn } from '@/signed-in';

export const metadata: Metadata = { title: 'Fields settings · PaperStack' };

// The organization's fields, for a role with `fields.manage`; anyone else gets the "no access"
// screen here, at this address. The api has the last word: a role changed meanwhile gets `403
// not_allowed`, and the same screen. The page gate only lets signed-in users here, so `signedIn` is
// always there.
export default async function FieldsSettingsPage() {
  const signedIn = await getSignedIn();
  const page = await loadIfAllowed(mayOpenSettings(signedIn, 'fields'), loadFieldsPage);
  if (page.kind === 'signed-out' || !signedIn) redirect(signInAddress('/settings/fields', true));
  return (
    <AppFrame signedIn={signedIn} current="settings" section="fields">
      {page.kind === 'loaded' ? (
        <FieldTable fields={page.data.items} />
      ) : page.kind === 'not-allowed' ? (
        <NoAccess />
      ) : (
        <PageLoadFailed title="Fields" problem="The fields could not be loaded" />
      )}
    </AppFrame>
  );
}
