import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { ExportList } from '@/components/exports/export-list';
import { NoAccess } from '@/components/no-access';
import { PageLoadFailed } from '@/components/page-load-failed';
import { loadExportsPage } from '@/exports-page-data';
import { loadIfAllowed } from '@/page-load';
import { signInAddress } from '@/sign-in-address';
import { can, getSignedIn } from '@/signed-in';

export const metadata: Metadata = { title: 'Exports · PaperStack' };

// The person's own exports, reached from the export tray, Profile and the ready and failed emails;
// not in the sidebar. Exporting needs `documents.download`, which every role holds; anyone without
// it gets the "no access" screen here. The page gate only lets signed-in users here.
export default async function ExportsPage() {
  const signedIn = await getSignedIn();
  const exports = await loadIfAllowed(can(signedIn, 'documents.download'), loadExportsPage);
  if (exports.kind === 'signed-out' || !signedIn) redirect(signInAddress('/exports', true));
  return (
    <AppFrame signedIn={signedIn}>
      {exports.kind === 'loaded' ? (
        <ExportList exports={exports.data.exports} />
      ) : exports.kind === 'not-allowed' ? (
        <NoAccess />
      ) : (
        <PageLoadFailed title="Exports" problem="Your exports could not be loaded" />
      )}
    </AppFrame>
  );
}
