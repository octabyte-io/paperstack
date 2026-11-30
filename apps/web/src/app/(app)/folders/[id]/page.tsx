import type { Metadata } from 'next';
import { DocumentsScreen } from '@/components/documents/documents-screen';
import { linkedDocumentId } from '@/document-link';
import { loadDocumentsPage } from '@/documents-page-data';
import { readFilter } from '@/filter-address';

interface FolderPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** The open folder's name as the tab's title (the page asks the api only once for both). */
export async function generateMetadata({
  params,
  searchParams,
}: FolderPageProps): Promise<Metadata> {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const data = await loadDocumentsPage(id, linkedDocumentId(query), readFilter(query).filter);
  if (data === 'folder-not-found') return { title: 'Folder not found · PaperStack' };
  const open = typeof data === 'string' ? undefined : data.folders.find((item) => item.id === id);
  return { title: `${open?.name ?? 'Documents'} · PaperStack` };
}

// One folder of the Documents page, at its own address: its subfolders, then the documents directly
// in it. `?document=<id>` opens that document's details panel.
export default async function FolderPage({ params, searchParams }: FolderPageProps) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  return <DocumentsScreen folderId={id} query={query} />;
}
