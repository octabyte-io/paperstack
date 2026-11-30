'use client';

import { cn } from '@paperstack/ui/lib/cn';
import { KeyFilter } from '@/components/search/tick-list';
import { TagDot } from '@/components/tags/tag-chip';
import type { DocumentTag } from '@/tag-line';

/**
 * The Tags button of the search page's filter row: ticks matched by name against the
 * organization's `tags` (`'failed'` when they could not be loaded). Its menu narrows the tags as
 * you type, each with its colour dot. Each ticked tag is its own word (all of). A failed list says
 * `tooManyRequests` when the flood limit refused it.
 */
export function TagsFilter({
  tags,
  tooManyRequests,
}: {
  tags: readonly DocumentTag[] | 'failed';
  tooManyRequests?: string | undefined;
}) {
  const failed = tags === 'failed';
  return (
    <KeyFilter
      name="Tags"
      menuKey="tag"
      words="tag words"
      choices={failed ? [] : tags}
      find={{ placeholder: 'Find a tag…', label: 'Find a tag', noMatch: 'No tag matches.' }}
      instead={
        failed ? (
          <p className="px-2.5 py-1.5 text-danger">
            {tooManyRequests ?? 'Tags could not be loaded. Reload the page.'}
          </p>
        ) : undefined
      }
      below={
        !failed && tags.length === 0 && <p className="px-2.5 py-1.5 text-ink-3">No tags yet.</p>
      }
    >
      {(tag, dimmed) => (
        <>
          <TagDot color={tag.color} />
          <span className={cn('min-w-0 flex-1 truncate', dimmed && 'text-ink-3')}>{tag.name}</span>
        </>
      )}
    </KeyFilter>
  );
}
