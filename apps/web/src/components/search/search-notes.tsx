import { Search, SearchX } from 'lucide-react';
import { EmptyNote } from '@/components/empty-note';
import { documentColumns } from '@/components/documents/document-row';
import { ClearFilters } from '@/components/search/search-filters';

/** What the Results page shows without search words: a calm ask to type some. */
export function NoSearchWords() {
  return (
    <EmptyNote icon={Search} title="Type something to search for">
      Search finds documents by their title, file name or description.
    </EmptyNote>
  );
}

/**
 * What the Results page shows when every search word was understood and nothing matches them:
 * calm, unlike the card listing words not understood. "Clear filters" too while they hold a key
 * word.
 */
export function NoResults() {
  return (
    <EmptyNote icon={SearchX} title="No documents match these search words.">
      Try fewer words, or check the spelling of names.
      <div className="mt-3 flex justify-center empty:hidden">
        <ClearFilters />
      </div>
    </EmptyNote>
  );
}

/** A grey bar standing in for text while it loads, `className` giving its width. */
function Bar({ className }: { className: string }) {
  return <span className={`block h-3 rounded-full bg-hover ${className}`} />;
}

/** Grey placeholder rows, shaped like the documents table's rows, while the results load. */
export function ResultsLoading() {
  return (
    <div
      role="status"
      aria-label="Loading results"
      aria-busy="true"
      className="motion-safe:animate-pulse"
    >
      {[0, 1, 2, 3, 4].map((row) => (
        <div
          key={row}
          className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b border-line px-4 py-3 last:border-b-0 sm:px-5 ${documentColumns}`}
        >
          <div className="flex items-center gap-3">
            <span className="block size-10 shrink-0 rounded-ctl bg-hover" />
            <div className="min-w-0 flex-1 space-y-2">
              <Bar className="w-2/3 max-w-72" />
              <Bar className="w-1/3 max-w-40" />
            </div>
          </div>
          <Bar className="hidden w-12 md:block" />
          <Bar className="hidden w-10 md:block" />
          <Bar className="hidden w-24 md:block" />
          <Bar className="w-16" />
          <span />
        </div>
      ))}
    </div>
  );
}
