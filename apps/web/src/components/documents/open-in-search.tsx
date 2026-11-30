'use client';

import { cn } from '@paperstack/ui/lib/cn';
import { Search } from 'lucide-react';
import Link from 'next/link';
import { useDocumentFilter } from '@/components/documents/document-filter';
import { filterSearchWords } from '@/filter-search-words';
import { searchAddress } from '@/search-address';

/**
 * While the documents list is filtered, a link opening its filter as search words on the search
 * page, across every folder (the folder is left out): a plain link, so Back comes back here.
 * When a condition names a field, option or user the page doesn't know, a short note in its
 * place, so no condition is dropped silently. Nothing while the filter is empty; `className`
 * places it.
 */
export function OpenInSearch({ className }: { className?: string }) {
  const { chosen, conditions, filtering, fields, users } = useDocumentFilter();
  if (!filtering) return null;
  const words = filterSearchWords(
    { tags: chosen, conditions: conditions.map(({ condition }) => condition) },
    fields,
    users,
  );
  if (words === undefined) {
    return (
      <p className={cn('text-sm text-ink-3', className)}>
        Can’t open in search: a condition names a field, option or user that is no longer there.
      </p>
    );
  }
  return (
    <Link
      href={searchAddress(words)}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-sm text-sm font-medium text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent/50',
        className,
      )}
    >
      <Search aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
      Open in search (all folders)
    </Link>
  );
}
