import { PageHeader } from '@paperstack/ui/components/page-header';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { AppFrame } from '@/components/app-frame';
import { NoSearchWords, ResultsLoading } from '@/components/search/search-notes';
import { SearchFilters } from '@/components/search/search-filters';
import { LoadedFilters, LoadedResults } from '@/components/search/search-screen';
import { searchAddress } from '@/search-address';
import { hasSearchWords } from '@/search-page-data';
import { signInAddress } from '@/sign-in-address';
import { getSignedIn } from '@/signed-in';

export const metadata: Metadata = { title: 'Search · PaperStack' };

// The results of a search across the whole organization, for the search words in `?q=`, exactly
// as typed, with the filter buttons under the title, and with `&document=<id>` opening a result's details panel (`&preview` its viewer).
// Without words it asks for some and never calls the api. Grey placeholder rows show while the
// results load. No place in the sidebar is current: search is not inside Documents or a folder.
// The page gate only lets signed-in people here.
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const addressParams = await searchParams;
  const { q } = addressParams;
  const words = typeof q === 'string' ? q : undefined;
  const signedIn = await getSignedIn();
  if (!signedIn) redirect(signInAddress(searchAddress(words), true));
  return (
    <AppFrame signedIn={signedIn} searchWords={words}>
      {hasSearchWords(words) ? (
        <>
          <PageHeader title="Results" description={`Documents matching “${words}”`} />
          {/* Not keyed by the words: a menu stays open while the search it changed runs. */}
          <Suspense fallback={<SearchFilters tags={[]} />}>
            <LoadedFilters signedIn={signedIn} />
          </Suspense>
          <Suspense key={words} fallback={<ResultsLoading />}>
            <LoadedResults words={words} addressParams={addressParams} signedIn={signedIn} />
          </Suspense>
        </>
      ) : (
        <>
          <PageHeader title="Search" />
          <NoSearchWords />
        </>
      )}
    </AppFrame>
  );
}
