'use client';

import { clearFilters, keyWordCount } from '@paperstack/search-words';
import { Button } from '@paperstack/ui/components/button';
import { DateFilter } from '@/components/search/date-filter';
import { FieldsFilter } from '@/components/search/fields-filter';
import { useSearchTyping } from '@/components/search/search-typing';
import { TagsFilter } from '@/components/search/tags-filter';
import { TypeFilter } from '@/components/search/type-filter';
import { UploaderFilter } from '@/components/search/uploader-filter';
import type { Field } from '@/field-list';
import type { DocumentTag } from '@/tag-line';
import type { ListedUser } from '@/user-list';

/**
 * "Clear filters", while the search words of the search that last ran hold a key word: it cuts
 * every key word out of the box text as it is now (unsent typing kept), keeps the free words and searches once.
 */
export function ClearFilters() {
  const { typed, ran, search } = useSearchTyping();
  if (keyWordCount(ran) === 0) return null;
  return (
    <Button
      variant="ghost"
      onClick={() => {
        search(clearFilters(typed), 'push');
      }}
    >
      Clear filters
    </Button>
  );
}

/**
 * The search page's row of filter buttons under its title: each writes search words into the
 * top-bar box and searches at once, then "Clear filters". `tags` are the organization's tags the
 * Tags menu offers, `teammates` the users besides the signed-in one the Uploaded by menu offers,
 * and `fields` the fields the Fields menu builds conditions on (each `'failed'` when they could not
 * be loaded), with `users` naming the users field words name and `me` the signed-in user. A menu
 * whose list could not be loaded says `tooManyRequests` (the shared "Too many requests" message)
 * when the flood limit refused it. On phones the row scrolls sideways.
 */
export function SearchFilters({
  tags,
  teammates = [],
  fields = [],
  users = [],
  me,
  tooManyRequests,
}: {
  tags: readonly DocumentTag[] | 'failed';
  teammates?: readonly ListedUser[] | 'failed';
  fields?: readonly Field[] | 'failed';
  users?: readonly ListedUser[];
  me?: ListedUser | undefined;
  tooManyRequests?: string | undefined;
}) {
  return (
    <div
      role="group"
      aria-label="Filters"
      className="flex items-center gap-2 overflow-x-auto px-4 pb-3 sm:px-5"
    >
      <TagsFilter tags={tags} tooManyRequests={tooManyRequests} />
      <TypeFilter />
      <UploaderFilter teammates={teammates} tooManyRequests={tooManyRequests} />
      <DateFilter />
      <FieldsFilter fields={fields} users={users} me={me} tooManyRequests={tooManyRequests} />
      <ClearFilters />
    </div>
  );
}
