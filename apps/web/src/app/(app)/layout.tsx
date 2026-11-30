import type { ReactNode } from 'react';
import { ExportProvider } from '@/components/exports/export-provider';
import { RecentFoldersProvider } from '@/components/folders/recent-folders-provider';
import { UploadProvider } from '@/components/uploads/upload-provider';
import { can, getSignedIn } from '@/signed-in';

// The layout every page in the app frame shares (Documents, Tags, Trash, Team, Profile, Settings
// and Status). It stays put while the person moves between these pages with in-app links (and through
// soft refreshes), so the uploads it holds keep going and the upload panel follows them. A full
// page load still ends them. Uploads are on by role alone; the Documents page brings the limits
// along with each drop or pick. It also says whose recent folders the pages read and add to, and
// holds the Export dialog and the export tray, which follows the person from page to page too.
export default async function AppLayout({ children }: { children: ReactNode }) {
  const signedIn = await getSignedIn();
  const owner = signedIn && {
    userId: signedIn.user.id,
    organizationId: signedIn.membership.organizationId,
  };
  return (
    <RecentFoldersProvider owner={owner}>
      <UploadProvider mayUpload={can(signedIn, 'documents.upload')}>
        <ExportProvider mayExport={can(signedIn, 'documents.download')}>{children}</ExportProvider>
      </UploadProvider>
    </RecentFoldersProvider>
  );
}
