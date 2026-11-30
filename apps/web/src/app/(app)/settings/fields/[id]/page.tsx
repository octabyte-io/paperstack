import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { FieldOptionsList, NoSuchOptionField } from '@/components/fields/field-options-list';
import { NoAccess } from '@/components/no-access';
import { PageLoadFailed } from '@/components/page-load-failed';
import { hasOptions } from '@/field-list';
import { fieldOptionsAddress } from '@/field-options';
import { loadFieldsPage } from '@/fields-page-data';
import { loadIfAllowed } from '@/page-load';
import { signInAddress } from '@/sign-in-address';
import { mayOpenSettings } from '@/settings-sections';
import { getSignedIn } from '@/signed-in';

export const metadata: Metadata = { title: 'Field options · PaperStack' };

// One select or multi-select field's options, for a role with `fields.manage`, like the rest of
// Settings › Fields; anyone else gets the "no access" screen here. The field comes from the field
// list, which carries every field's options. The page gate only lets signed-in users here.
export default async function FieldOptionsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const signedIn = await getSignedIn();
  const page = await loadIfAllowed(mayOpenSettings(signedIn, 'fields'), loadFieldsPage);
  if (page.kind === 'signed-out' || !signedIn) {
    redirect(signInAddress(fieldOptionsAddress(id), true));
  }
  const field = page.kind === 'loaded' ? page.data.items.find((item) => item.id === id) : undefined;
  return (
    <AppFrame signedIn={signedIn} current="settings" section="fields">
      {page.kind === 'loaded' ? (
        field && hasOptions(field) ? (
          <FieldOptionsList field={field} />
        ) : (
          <NoSuchOptionField />
        )
      ) : page.kind === 'not-allowed' ? (
        <NoAccess />
      ) : (
        <PageLoadFailed title="Options" problem="The field's options could not be loaded" />
      )}
    </AppFrame>
  );
}
