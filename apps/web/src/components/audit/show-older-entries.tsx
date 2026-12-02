import { ShowMore } from '@/components/show-more';
import { type MorePages } from '@/components/use-paged-list';

/**
 * The foot of a list of audit entries shown a page at a time (as `usePagedList` gives it): "Show
 * older entries" while there are more, saying why after an older page could not be loaded;
 * nothing on the last page.
 */
export function ShowOlderEntries({ paged }: { paged: MorePages }) {
  if (paged.list.nextCursor === null) return null;
  return (
    <ShowMore
      label="Show older entries"
      loading={paged.loading}
      failed={paged.moreFailed}
      failedText={paged.whyMoreFailed ?? 'Older entries could not be loaded. Try again.'}
      onClick={paged.showMore}
    />
  );
}
