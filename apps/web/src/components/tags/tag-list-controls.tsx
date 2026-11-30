'use client';

import { cn } from '@paperstack/ui/lib/cn';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@paperstack/ui/components/dropdown-menu';
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from 'lucide-react';
import Form from 'next/form';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { type TagSort, tagSorts, tagsAddress } from '@/tag-list';
import { columnsOf } from './tag-row';

/** The search box: sends `q` to this page, keeping `sort`, so the address holds both. */
export function TagSearch({ search, sort }: { search: string; sort: TagSort }) {
  return (
    <Form action="/tags" role="search" className="w-full sm:w-64">
      {sort !== 'name' && <input type="hidden" name="sort" value={sort} />}
      <label className="flex h-8 items-center gap-2 rounded-ctl border border-line bg-surface px-2.5 text-sm text-ink-3 focus-within:ring-2 focus-within:ring-accent/50">
        <Search aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
        <input
          type="search"
          name="q"
          defaultValue={search}
          aria-label="Find a tag"
          placeholder="Find a tag"
          className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-ink-3"
        />
      </label>
    </Form>
  );
}

/**
 * The sort button: names the current sort, and its menu (glass, a frame element) offers each of
 * {@link tagSorts}; picking one opens the list again from its first page in that order.
 */
export function SortButton({ search, sort }: { search: string; sort: TagSort }) {
  const router = useRouter();
  const label = tagSorts.find((choice) => choice.sort === sort)?.label;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Sort: ${String(label)}`}
        className="inline-flex h-8 items-center gap-1.5 rounded-ctl border border-line bg-surface px-2.5 text-sm outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50 data-popup-open:bg-hover"
      >
        <ArrowUpDown aria-hidden className="size-3.5 text-ink-3" />
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={sort}
          onValueChange={(chosen: TagSort) => {
            router.push(tagsAddress({ search, sort: chosen }));
          }}
        >
          <DropdownMenuLabel>Sort by</DropdownMenuLabel>
          {tagSorts.map((choice) => (
            <DropdownMenuRadioItem key={choice.sort} value={choice.sort} closeOnClick>
              {choice.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A column heading that sorts the list by `by`: a link to this page in that order, marked as the
 * current order (`direction`) when it is.
 */
function SortHeading({
  children,
  by,
  direction,
  search,
  sort,
}: {
  children: ReactNode;
  by: TagSort;
  direction: 'ascending' | 'descending';
  search: string;
  sort: TagSort;
}) {
  const current = sort === by;
  return (
    <div role="columnheader" aria-sort={current ? direction : undefined}>
      <Link
        href={tagsAddress({ search, sort: by })}
        className={cn(
          'inline-flex items-center gap-1 rounded-ctl outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50',
          current && 'text-ink',
        )}
      >
        {children}
        {current &&
          (direction === 'ascending' ? (
            <ArrowUp aria-hidden className="size-3" />
          ) : (
            <ArrowDown aria-hidden className="size-3" />
          ))}
      </Link>
    </div>
  );
}

/**
 * The table's column headings, each sorting the list by its column (`search` and `sort` are the
 * current ones), plus the ⋯ column's when `manage`.
 */
export function TagTableHead({
  search,
  sort,
  manage,
}: {
  search: string;
  sort: TagSort;
  manage: boolean;
}) {
  return (
    <div
      role="row"
      className={cn(
        columnsOf(manage),
        'hidden border-y border-line px-5 py-2 text-xs font-medium text-ink-2 md:grid',
      )}
    >
      <SortHeading by="name" direction="ascending" search={search} sort={sort}>
        Tag
      </SortHeading>
      <SortHeading by="most_used" direction="descending" search={search} sort={sort}>
        Documents
      </SortHeading>
      {manage && <div role="columnheader" aria-label="Actions" />}
    </div>
  );
}
