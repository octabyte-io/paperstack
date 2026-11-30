'use client';

import { cn } from '@paperstack/ui/lib/cn';
import { KeyFilter } from '@/components/search/tick-list';
import type { ListedUser } from '@/user-list';

/**
 * One choice of the Uploaded by menu: "Me", or a teammate shown by `name` with their `email`
 * beneath, which is what their word writes.
 */
interface Uploader {
  id: string;
  name: string;
  email?: string;
}

/** "Me", written `me`: whoever opens the search, so a shared link means the same for everyone. */
const me: Uploader = { id: 'me', name: 'Me' };

/**
 * The Uploaded by button of the search page's filter row: "Me" first, then each of the signed-in
 * user's `teammates` (`'failed'` when they could not be loaded). Several ticked users share one
 * comma word (any of): `by:me`, and a teammate by email (`by:sara@example.com`). The find box
 * narrows by name or email. A user not in the list (a deleted one) ticks nothing. A failed list
 * says `tooManyRequests` when the flood limit refused it.
 */
export function UploaderFilter({
  teammates,
  tooManyRequests,
}: {
  teammates: readonly ListedUser[] | 'failed';
  tooManyRequests?: string | undefined;
}) {
  const failed = teammates === 'failed';
  const choices: Uploader[] = [
    me,
    ...(failed ? [] : teammates).map(({ id, name, email }) => ({ id, name, email })),
  ];
  return (
    <KeyFilter
      name="Uploaded by"
      menuKey="by"
      words="uploaded by words"
      choices={choices}
      wordOf={({ id, email }) => email ?? id}
      textOf={({ name, email }) => (email ? `${name} ${email}` : name)}
      find={{
        placeholder: 'Find a teammate…',
        label: 'Find a teammate',
        noMatch: 'No matching teammates',
      }}
      below={
        failed && (
          <p className="px-2.5 py-1.5 text-danger">
            {tooManyRequests ?? 'Teammates could not be loaded. Reload the page.'}
          </p>
        )
      }
    >
      {(uploader, dimmed) => (
        <span className={cn('flex min-w-0 flex-1 flex-col', dimmed && 'text-ink-3')}>
          <span className="truncate">{uploader.name}</span>
          {uploader.email && (
            <span className={cn('truncate text-xs', !dimmed && 'text-ink-2')}>
              {uploader.email}
            </span>
          )}
        </span>
      )}
    </KeyFilter>
  );
}
