import { cn } from '@paperstack/ui/lib/cn';
import Link from 'next/link';
import { tagDotClasses } from '@/tag-colors';
import { tagFilterAddress } from '@/tag-list';
import { loadMostUsedTags } from '@/tags-page-data';

/**
 * The organization's most-used tags, listed under the sidebar's Tags link: each with its color dot
 * and how many documents carry it, opening the documents list filtered to it. Nothing when the
 * organization has no tags (or they can't be loaded).
 */
export async function SidebarTags() {
  const tags = await loadMostUsedTags();
  if (tags.length === 0) return null;
  return (
    <ul aria-label="Most-used tags" className="mt-0.5 ml-5 space-y-0.5 border-l border-line pl-2">
      {tags.map((tag) => (
        <li key={tag.id}>
          <Link
            href={tagFilterAddress(tag.id)}
            title={tag.name}
            className="flex items-center gap-2.5 rounded-ctl px-2.5 py-1.5 text-sm text-ink-2 hover:bg-hover hover:text-ink"
          >
            <span className={cn('size-2.5 shrink-0 rounded-full', tagDotClasses[tag.color])} />
            <span className="flex-1 truncate">{tag.name}</span>
            <span className="text-xs text-ink-3 tabular-nums">{tag.documentCount}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
