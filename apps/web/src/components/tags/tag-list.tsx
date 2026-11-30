'use client';

import { Button } from '@paperstack/ui/components/button';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { Plus, Tag as TagIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { ShowMore } from '@/components/show-more';
import { usePagedList } from '@/components/use-paged-list';
import { runApiAction } from '@/components/api-action';
import { rateLimitedText } from '@/form-problem';
import { createApiClient } from '@/lib/api/client';
import { randomTagColor, type TagColor } from '@/tag-colors';
import {
  createTag,
  saveTagOutcome,
  type Tag,
  type TagPage,
  type TagSort,
  tagChanges,
  tagListQuery,
  withChanged,
  withCreated,
  withoutTag,
} from '@/tag-list';
import { DeleteTagDialog } from './delete-tag-dialog';
import { SortButton, TagSearch, TagTableHead } from './tag-list-controls';
import { TagEditorRow } from './tag-editor-row';
import { TagRow } from './tag-row';

/** Changes a tag (only `changes`) and turns the answer into what its row does next. */
const changeTag = (id: string, changes: { name?: string; color?: TagColor }) =>
  runApiAction(
    (api) => api.PATCH('/api/v1/tags/{id}', { params: { path: { id } }, body: changes }),
    saveTagOutcome,
  );

/** The calm state of an organization with no tags yet, with `action` to make the first. */
function NoTagsYet({ action }: { action: ReactNode }) {
  return (
    <div className="flex flex-col items-center border-t border-line px-6 py-16 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-accent/10 text-accent">
        <TagIcon className="size-6" strokeWidth={1.75} />
      </span>
      <h2 className="mt-4 text-base font-semibold">No tags yet</h2>
      <p className="mt-1 max-w-sm text-sm text-ink-2">
        Tags are colored names your whole organization shares, like “Invoice” or “Urgent”, to group
        documents.
      </p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/**
 * The Tags page's content: the organization's tags in `sort` order, a page at a time, each with its
 * chip and document count, a search box (`search` is the current one), and the sorts from the column
 * headings and a sort button. With `canCreate`, "New tag" opens an editing row at the top of the
 * table; without it, a note says who can create tags. With `canManage`, clicking a tag's name
 * renames it in its row, its dot recolors it at once, and Delete in its ⋯ menu asks first, then
 * deletes it.
 */
export function TagList({
  firstPage,
  search,
  sort,
  canCreate,
  canManage,
}: {
  firstPage: TagPage;
  search: string;
  sort: TagSort;
  canCreate: boolean;
  canManage: boolean;
}) {
  const { list, setList, loading, moreFailed, whyMoreFailed, showMore } = usePagedList(
    firstPage,
    (cursor) =>
      createApiClient()
        .GET('/api/v1/tags', { params: { query: tagListQuery(search, sort, cursor) } })
        .then(({ data, error }) => data ?? rateLimitedText(error)),
  );
  const [creating, setCreating] = useState<TagColor | false>(false);
  const [freshId, setFreshId] = useState<string>();
  const [renaming, setRenaming] = useState<string>();
  const [recolorNote, setRecolorNote] = useState<{ id: string; note: string }>();
  const [deleting, setDeleting] = useState<Tag>();
  // The sidebar's most-used tags come from the server: ask it again after every change.
  const router = useRouter();
  const refreshSidebar = () => {
    router.refresh();
  };

  // Shows the new color at once, and puts the old one back if the api refuses it.
  const recolor = (tag: Tag, color: TagColor) => {
    setRecolorNote(undefined);
    setList((shown) => withChanged(shown, { ...tag, color }));
    void changeTag(tag.id, { color }).then((outcome) => {
      if (outcome.kind === 'saved') {
        setList((shown) => withChanged(shown, outcome.tag));
        refreshSidebar();
      } else {
        setList((shown) => withChanged(shown, tag));
        setRecolorNote({ id: tag.id, note: outcome.note });
      }
    });
  };

  const newTag = canCreate && (
    <Button
      variant="primary"
      onClick={() => {
        setCreating(randomTagColor());
        setRenaming(undefined);
      }}
    >
      <Plus /> New tag
    </Button>
  );
  const noTagsYet = list.items.length === 0 && search === '' && creating === false;

  return (
    <>
      <PageHeader
        title="Tags"
        description="Colored names your whole organization shares to group documents."
        actions={noTagsYet ? undefined : newTag}
      />
      {noTagsYet ? (
        <NoTagsYet action={newTag} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5 sm:px-5">
            <TagSearch search={search} sort={sort} />
            <div className="ml-auto">
              <SortButton search={search} sort={sort} />
            </div>
          </div>
          <div role="table" aria-label="Tags" className="text-sm">
            <TagTableHead search={search} sort={sort} manage={canManage} />
            {creating !== false && (
              <TagEditorRow
                start={{ name: '', color: creating }}
                saveLabel="Create"
                save={async (name, color) => {
                  const outcome = await createTag(name, color);
                  if (outcome.kind === 'refused') return outcome.note;
                  setCreating(false);
                  setFreshId(outcome.tag.id);
                  setList((shown) => withCreated(shown, outcome.tag));
                  refreshSidebar();
                  return undefined;
                }}
                onCancel={() => {
                  setCreating(false);
                }}
              />
            )}
            {list.items.map((tag) =>
              renaming === tag.id ? (
                <TagEditorRow
                  key={tag.id}
                  start={tag}
                  saveLabel="Save"
                  save={async (name, color) => {
                    const changes = tagChanges(tag, name, color);
                    const outcome = changes
                      ? await changeTag(tag.id, changes)
                      : { kind: 'saved' as const, tag };
                    if (outcome.kind === 'refused') return outcome.note;
                    setRenaming(undefined);
                    setList((shown) => withChanged(shown, outcome.tag));
                    refreshSidebar();
                    return undefined;
                  }}
                  onCancel={() => {
                    setRenaming(undefined);
                  }}
                />
              ) : (
                <TagRow
                  key={tag.id}
                  tag={tag}
                  fresh={tag.id === freshId}
                  manage={
                    canManage
                      ? {
                          onRename: () => {
                            setRenaming(tag.id);
                            setCreating(false);
                            setRecolorNote(undefined);
                          },
                          onRecolor: (color) => {
                            recolor(tag, color);
                          },
                          onDelete: () => {
                            setDeleting(tag);
                          },
                          note: recolorNote?.id === tag.id ? recolorNote.note : undefined,
                        }
                      : undefined
                  }
                />
              ),
            )}
          </div>
          {list.items.length === 0 && search !== '' && (
            <p className="px-5 py-8 text-center text-sm text-ink-3">No tag matches “{search}”.</p>
          )}
        </>
      )}
      {list.nextCursor !== null && (
        <ShowMore
          loading={loading}
          failed={moreFailed}
          failedText={whyMoreFailed ?? 'More tags could not be loaded. Try again.'}
          onClick={showMore}
        />
      )}
      {!canCreate && (
        <p className="border-t border-line px-5 py-3 text-xs text-ink-3">
          You can see tags. Owners, Admins and Members can create them.
        </p>
      )}
      <DeleteTagDialog
        tag={deleting}
        onClose={() => {
          setDeleting(undefined);
        }}
        onDeleted={(id) => {
          setList((shown) => withoutTag(shown, id));
          refreshSidebar();
        }}
      />
    </>
  );
}
