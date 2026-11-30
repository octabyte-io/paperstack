import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { NoAccess } from '@/components/no-access';
import { PageLoadFailed } from '@/components/page-load-failed';
import { TrashList } from '@/components/trash/trash-list';
import { loadIfAllowed } from '@/page-load';
import { signInAddress } from '@/sign-in-address';
import { can, getSignedIn } from '@/signed-in';
import { loadTrashPage } from '@/trash-page-data';

export const metadata: Metadata = { title: 'Trash · PaperStack' };

// Only a role with `documents.delete` may open the trash; anyone else gets the "no access" screen
// here, at this address. The api has the last word: a role changed meanwhile gets
// `403 not_allowed`, and the same screen. The page gate only lets signed-in users here.
export default async function TrashPage() {
  const signedIn = await getSignedIn();
  const trash = await loadIfAllowed(can(signedIn, 'documents.delete'), loadTrashPage);
  if (trash.kind === 'signed-out' || !signedIn) redirect(signInAddress('/trash', true));
  return (
    <AppFrame signedIn={signedIn} current="trash">
      {trash.kind === 'loaded' ? (
        <TrashList
          firstPage={trash.data.firstPage}
          canDeleteForGood={can(signedIn, 'trash.deleteForGood')}
        />
      ) : trash.kind === 'not-allowed' ? (
        <NoAccess />
      ) : (
        <PageLoadFailed title="Trash" problem="The trash could not be loaded" />
      )}
    </AppFrame>
  );
}
