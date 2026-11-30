import type { Metadata } from 'next';
import { DocumentsScreen } from '@/components/documents/documents-screen';

export const metadata: Metadata = { title: 'Documents · PaperStack' };

// The top of the Documents page: the top folders, then the documents in no folder. The page gate
// only lets signed-in people here; sign-in lands here, and so does joining with an invite, with the
// welcome marker. `?document=<id>` opens that document's details panel.
export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <DocumentsScreen query={await searchParams} />;
}
