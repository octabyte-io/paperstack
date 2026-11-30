import { Alert } from '@paperstack/ui/components/alert';
import { PageBody } from '@paperstack/ui/components/page-body';
import { PageHeader } from '@paperstack/ui/components/page-header';
import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { DocumentList } from '@/components/documents/document-list';
import { FilterProvider } from '@/components/documents/document-filter';
import { WelcomeCard } from '@/components/documents/welcome-card';
import { TimeZoneCookie } from '@/components/time-zone-cookie';
import { linkAddress, readAddressLink } from '@/document-link';
import { loadDocumentsPage } from '@/documents-page-data';
import { filterAddress, readFilter } from '@/filter-address';
import { folderAddress } from '@/folder-tree';
import { signInAddress } from '@/sign-in-address';
import { accessManager, can, documentAccess, getSignedIn } from '@/signed-in';
import { timeZoneOf } from '@/time-zone';
import { showsWelcome } from '@/welcome';
import { pageLoadFailedText } from '@/page-load';

/**
 * The Documents page at the top (no `folderId`) or in one folder: what is there, a calm "not
 * found" for a folder the organization doesn't have, or a note when the api couldn't answer.
 * `?document=<id>` in `query` opens that document's details panel (and its viewer with
 * `&preview`, or `&preview=<number>` for an older version); `?tag=<id>` and
 * `?field=<fieldId>:<condition>:<value>` (each one or many) filter the list by tags and field values.
 * The viewer's time zone is kept in a cookie, for the api to judge days by.
 */
export async function DocumentsScreen({
  folderId,
  query,
}: {
  folderId?: string;
  query: Record<string, string | string[] | undefined>;
}) {
  const documentLink = readAddressLink(query);
  const link = readFilter(query);
  const [signedIn, data, incoming] = await Promise.all([
    getSignedIn(),
    loadDocumentsPage(folderId, documentLink.id, link.filter),
    headers(),
  ]);
  const here = filterAddress(folderId === undefined ? '/' : folderAddress(folderId), link.filter);
  if (data === 'signed-out') redirect(signInAddress(linkAddress(here, documentLink), true));
  const filter = typeof data === 'string' ? undefined : data.filter;
  // A first visit has no time zone cookie yet: date-and-time conditions were judged in UTC.
  const judgedInUtc =
    timeZoneOf(incoming.get('cookie')) === undefined &&
    (filter?.conditions ?? []).some(
      ({ fieldId }) => filter?.fields.find(({ id }) => id === fieldId)?.type === 'date_time',
    );
  const access = documentAccess(signedIn);
  return (
    <FilterProvider
      chosen={filter?.tags ?? []}
      conditions={filter?.conditions ?? []}
      fields={filter?.fields ?? []}
      users={filter?.users}
      me={access.me}
      dropped={filter?.dropped ?? []}
      linkNote={link.note}
    >
      <TimeZoneCookie refresh={judgedInUtc} />
      <AppFrame signedIn={signedIn} current="documents" openFolderId={filter && folderId}>
        {data === 'failed' ? (
          <>
            <PageHeader title="Documents" />
            <PageBody>
              <Alert title="Your documents could not be loaded">{pageLoadFailedText()}</Alert>
            </PageBody>
          </>
        ) : data === 'folder-not-found' ? (
          <>
            <PageHeader title="Folder not found" />
            <PageBody>
              <Alert tone="info" title="This folder isn't available. It may have been deleted.">
                <Link href="/" className="font-medium text-accent hover:underline">
                  Go to Documents
                </Link>
              </Alert>
            </PageBody>
          </>
        ) : (
          <DocumentList
            // A new folder or filter starts a new list, with its own pages, selection and panel.
            key={here}
            folders={data.folders}
            topDocumentCount={data.topDocumentCount}
            openFolderId={folderId}
            firstPage={data.firstPage}
            limits={data.limits}
            linked={data.linked}
            folderAccess={data.access}
            linkedPreview={documentLink.preview}
            linkedVersion={documentLink.version}
            {...access}
            canUpload={can(signedIn, 'documents.upload')}
            topLevel={signedIn?.topLevel ?? 'view'}
            canManageFolders={can(signedIn, 'folders.manage')}
            canDeleteFolders={can(signedIn, 'folders.delete')}
            accessManager={accessManager(signedIn)}
            notice={
              signedIn && showsWelcome(query) ? (
                <WelcomeCard email={signedIn.user.email} />
              ) : undefined
            }
          />
        )}
      </AppFrame>
    </FilterProvider>
  );
}
