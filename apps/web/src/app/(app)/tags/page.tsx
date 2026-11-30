import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AppFrame } from '@/components/app-frame';
import { NoAccess } from '@/components/no-access';
import { PageLoadFailed } from '@/components/page-load-failed';
import { TagList } from '@/components/tags/tag-list';
import { loadIfAllowed } from '@/page-load';
import { signInAddress } from '@/sign-in-address';
import { tagSortOf, tagsAddress } from '@/tag-list';
import { can, getSignedIn } from '@/signed-in';
import { loadTagsPage } from '@/tags-page-data';

export const metadata: Metadata = { title: 'Tags · PaperStack' };

// Every role may see the organization's tags; `?q=` searches them by name and `?sort=` orders them
// (Name A–Z unless it says `most_used` or `newest`). The page gate only lets signed-in people here.
export default async function TagsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { q, sort: asked } = await searchParams;
  const search = typeof q === 'string' ? q.trim() : '';
  const sort = tagSortOf(asked);
  const signedIn = await getSignedIn();
  const tags = await loadIfAllowed(can(signedIn, 'documents.view'), () =>
    loadTagsPage(search, sort),
  );
  if (tags.kind === 'signed-out' || !signedIn) {
    redirect(signInAddress(tagsAddress({ search, sort }), true));
  }
  return (
    <AppFrame signedIn={signedIn} current="tags">
      {tags.kind === 'loaded' ? (
        <TagList
          key={tagsAddress({ search, sort })}
          firstPage={tags.data.firstPage}
          search={search}
          sort={sort}
          canCreate={can(signedIn, 'tags.create')}
          canManage={can(signedIn, 'tags.manage')}
        />
      ) : tags.kind === 'not-allowed' ? (
        <NoAccess />
      ) : (
        <PageLoadFailed title="Tags" problem="The tags could not be loaded" />
      )}
    </AppFrame>
  );
}
