import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { DocumentNotFound } from '@/components/documents/document-not-found';
import { DocumentPage } from '@/components/documents/document-page';
import { PageLoadFailed } from '@/components/page-load-failed';
import { documentPageAddress } from '@/document-link';
import { loadDocumentPage } from '@/document-page-data';
import { signInAddress } from '@/sign-in-address';
import { documentAccess, getSignedIn } from '@/signed-in';

interface DocumentPageProps {
  params: Promise<{ id: string }>;
}

/** The document's title as the tab's title (the page asks the api only once for both). */
export async function generateMetadata({ params }: DocumentPageProps): Promise<Metadata> {
  const data = await loadDocumentPage((await params).id);
  if (data === 'not-found') return { title: 'Document not found · PaperStack' };
  return { title: `${typeof data === 'string' ? 'Document' : data.document.title} · PaperStack` };
}

// One document's own page, for anyone who may see it: the file beside all its details. A document
// they can't see, or one in the trash, gets the calm "not found" note; a session that ended sends
// them to sign in and back here.
export default async function DocumentAddressPage({ params }: DocumentPageProps) {
  const { id } = await params;
  const [signedIn, data] = await Promise.all([getSignedIn(), loadDocumentPage(id)]);
  if (data === 'signed-out') redirect(signInAddress(documentPageAddress(id), true));
  return (
    <AppFrame
      signedIn={signedIn}
      current="documents"
      openFolderId={typeof data === 'string' ? undefined : data.document.folder?.id}
    >
      {data === 'not-found' ? (
        <DocumentNotFound />
      ) : data === 'failed' ? (
        <PageLoadFailed title="Document" problem="The document could not be loaded" />
      ) : (
        <DocumentPage
          // Another document starts afresh, with its own tabs and changes.
          key={data.document.id}
          document={data.document}
          folders={data.folders}
          limits={data.limits}
          topLevel={signedIn?.topLevel ?? 'view'}
          {...documentAccess(signedIn)}
        />
      )}
    </AppFrame>
  );
}
