'use client';

import { cn } from '@paperstack/ui/lib/cn';
import { KeyFilter } from '@/components/search/tick-list';

/** The file types the Type menu offers: the short word it writes (`id`), and its name. */
const fileTypes = [
  { id: 'pdf', name: 'PDF' },
  { id: 'word', name: 'Word' },
  { id: 'excel', name: 'Excel' },
  { id: 'image', name: 'Image' },
] as const;

/**
 * The Type button of the search page's filter row: PDF, Word, Excel and Image. Several ticked
 * types share one comma word (any of), written with the short words `pdf`, `word`, `excel` and
 * `image`.
 */
export function TypeFilter() {
  return (
    <KeyFilter
      name="Type"
      menuKey="type"
      words="type words"
      choices={fileTypes}
      wordOf={({ id }) => id}
    >
      {(type, dimmed) => (
        <span className={cn('min-w-0 flex-1 truncate', dimmed && 'text-ink-3')}>{type.name}</span>
      )}
    </KeyFilter>
  );
}
