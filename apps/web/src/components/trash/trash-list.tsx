'use client';

import { Button } from '@paperstack/ui/components/button';
import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { Toast } from '@paperstack/ui/components/toast';
import { useNow } from '@paperstack/ui/lib/use-now';
import { LoaderCircle, RotateCcw, Trash2, X } from 'lucide-react';
import { useCallback, useState } from 'react';
import { typeIcons } from '@/components/documents/document-type-icons';
import { NamedUser } from '@/components/named-user';
import { ShowMore } from '@/components/show-more';
import { runApiAction } from '@/components/api-action';
import { usePagedList } from '@/components/use-paged-list';
import { typeName } from '@/document-format';
import {
  deleteForGoodOutcome,
  emptyTrashOutcome,
  restoreOutcome,
  withoutDocument,
} from '@/document-trash';
import { rateLimitedText } from '@/form-problem';
import { createApiClient } from '@/lib/api/client';
import { formatMoment } from '@/time-format';
import {
  daysLeft,
  deleteForGoodConfirm,
  restoreToTopConfirm,
  type TrashedDocument,
  type TrashPage,
} from '@/trash-list';

/** Loads the page after `cursor` through the shared browser-side client (an ended session goes to sign-in). */
async function loadPageAfter(cursor: string): Promise<TrashPage | string | undefined> {
  const { data, error } = await createApiClient().GET('/api/v1/trash', {
    params: { query: { cursor } },
  });
  return data ?? rateLimitedText(error);
}

/**
 * When the document was moved to the trash, by whom, and the days it has left (in the warning
 * colour when few), worded in the viewer's own clock, locale and time zone.
 */
function Trashed({ item }: { item: TrashedDocument }) {
  const now = useNow();
  const deleted = now && formatMoment(item.deletedAt, now);
  const left = now && daysLeft(item.deletedForGoodAt, now);
  return (
    <div className="truncate text-xs text-ink-3">
      Deleted{' '}
      <time dateTime={item.deletedAt} title={deleted?.full}>
        {deleted?.label}
      </time>{' '}
      by <NamedUser user={item.deletedBy} />
      {left && (
        <>
          {' · '}
          <span className={left.soon ? 'font-medium text-warning' : ''}>{left.label}</span>
        </>
      )}
    </div>
  );
}

/**
 * One trashed document: its type icon, title, when and by whom it was trashed, Restore, and Delete
 * for good when `onDeleteForGood` is given.
 */
function TrashRow({
  item,
  restoring,
  onRestore,
  onDeleteForGood,
}: {
  item: TrashedDocument;
  restoring: boolean;
  onRestore: (item: TrashedDocument) => void;
  onDeleteForGood: ((item: TrashedDocument) => void) | undefined;
}) {
  const { icon: Icon, color } = typeIcons[typeName(item.mimeType)];
  return (
    <div
      role="row"
      data-trashed={item.id}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 last:border-b-0 sm:px-5"
    >
      <div role="cell" className="flex min-w-0 flex-1 basis-60 items-center gap-3">
        <Icon aria-hidden className={`size-5 shrink-0 ${color}`} strokeWidth={1.75} />
        <div className="min-w-0">
          <div className="truncate font-medium" title={item.title}>
            {item.title}
          </div>
          <Trashed item={item} />
        </div>
      </div>
      <div role="cell" className="ml-auto flex gap-2">
        <Button
          size="sm"
          disabled={restoring}
          focusableWhenDisabled
          aria-label={`Restore ${item.title}`}
          onClick={() => {
            onRestore(item);
          }}
        >
          {restoring ? <LoaderCircle className="animate-spin" /> : <RotateCcw />}
          Restore
        </Button>
        {onDeleteForGood && (
          <Button
            size="sm"
            variant="ghost"
            className="text-danger hover:text-danger"
            aria-label={`Delete ${item.title} for good`}
            onClick={() => {
              onDeleteForGood(item);
            }}
          >
            <X />
            Delete for good
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * What the last Restore, Delete for good or Empty trash left to say: what was done, or why it
 * wasn't.
 */
type TrashNote =
  | { kind: 'restored' | 'deleted'; item: TrashedDocument }
  | { kind: 'emptied' }
  | { kind: 'gone' | 'failed'; note: string };

/** What the confirm box asks about: one trashed document, or the whole trash. */
type DeletingForGood = { kind: 'one'; item: TrashedDocument } | { kind: 'all' };

/**
 * The Trash page's content: the organization's one shared trash, newest-trashed first, a page at a
 * time with "Show more". Each row shows the title, when and by whom it was trashed and its days
 * left, with Restore, after which the row leaves and a toast says so; a document left to the Owner
 * and Admins asks first, since it restores to the top where everyone can see it (only the people
 * named on it when it is limited). With `canDeleteForGood`, each row also has Delete for good and
 * the page has Empty trash, both asking first in a confirm box. There is no details panel and no download: trashed documents are out of use until restored.
 */
export function TrashList({
  firstPage,
  canDeleteForGood,
}: {
  firstPage: TrashPage;
  canDeleteForGood: boolean;
}) {
  const { list, setList, loading, moreFailed, whyMoreFailed, showMore } = usePagedList(
    firstPage,
    loadPageAfter,
  );
  const [restoring, setRestoring] = useState<ReadonlySet<string>>(new Set());
  const [note, setNote] = useState<TrashNote>();
  const [deletingForGood, setDeletingForGood] = useState<DeletingForGood>();
  const [deletingForGoodBusy, setDeletingForGoodBusy] = useState(false);
  const [restoringToTop, setRestoringToTop] = useState<TrashedDocument>();
  const closeNote = useCallback(() => {
    setNote(undefined);
  }, []);

  const restore = (item: TrashedDocument) => {
    setRestoring((ids) => new Set(ids).add(item.id));
    void runApiAction(
      (api) => api.POST('/api/v1/trash/{id}/restore', { params: { path: { id: item.id } } }),
      restoreOutcome,
    ).then((outcome) => {
      setRestoring((ids) => new Set([...ids].filter((id) => id !== item.id)));
      if (outcome.kind === 'restored') {
        setList((shown) => withoutDocument(shown, item.id));
        setNote({ kind: 'restored', item });
      } else {
        setNote({ kind: 'failed', note: outcome.note });
      }
    });
  };

  // A document left to the Owner and Admins lands at the top, open to everyone (or, when limited,
  // to the people named on it): ask first.
  const askRestore = (item: TrashedDocument) => {
    if (item.leftToOwnerAndAdmins) setRestoringToTop(item);
    else restore(item);
  };

  const deleteOneForGood = (item: TrashedDocument) =>
    runApiAction(
      (api) => api.DELETE('/api/v1/trash/{id}', { params: { path: { id: item.id } } }),
      deleteForGoodOutcome,
    ).then((outcome) => {
      if (outcome.kind !== 'failed') setList((shown) => withoutDocument(shown, item.id));
      setNote(outcome.kind === 'deleted' ? { kind: 'deleted', item } : outcome);
    });

  // Everything in the trash at that moment is gone, also the pages not loaded yet.
  const emptyTrash = () =>
    runApiAction((api) => api.DELETE('/api/v1/trash'), emptyTrashOutcome).then((outcome) => {
      if (outcome.kind === 'emptied') setList({ items: [], nextCursor: null });
      setNote(outcome);
    });

  const confirmDeleteForGood = () => {
    if (!deletingForGood) return;
    setDeletingForGoodBusy(true);
    void (
      deletingForGood.kind === 'one' ? deleteOneForGood(deletingForGood.item) : emptyTrash()
    ).then(() => {
      setDeletingForGoodBusy(false);
      setDeletingForGood(undefined);
    });
  };

  const restoreToTopText = restoringToTop && restoreToTopConfirm(restoringToTop);

  const confirmText =
    deletingForGood &&
    deleteForGoodConfirm(
      deletingForGood.kind === 'one'
        ? { kind: 'one', title: deletingForGood.item.title }
        : deletingForGood,
    );

  return (
    <>
      <PageHeader
        title="Trash"
        description="Deleted documents stay here for a limited time, then they are deleted for good."
        actions={
          canDeleteForGood &&
          list.items.length > 0 && (
            <Button
              className="text-danger"
              onClick={() => {
                setDeletingForGood({ kind: 'all' });
              }}
            >
              <Trash2 />
              Empty trash
            </Button>
          )
        }
      />
      {list.items.length === 0 ? (
        <div className="grid place-items-center px-6 py-16 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-hover text-ink-2">
            <Trash2 className="size-6" strokeWidth={1.75} />
          </span>
          <p className="mt-3 font-medium">The trash is empty.</p>
          <p className="mt-1 text-sm text-ink-2">Documents moved to the trash show here.</p>
        </div>
      ) : (
        <div role="table" aria-label="Trash" className="border-t border-line text-sm">
          {list.items.map((item) => (
            <TrashRow
              key={item.id}
              item={item}
              restoring={restoring.has(item.id)}
              onRestore={askRestore}
              onDeleteForGood={
                canDeleteForGood
                  ? (one) => {
                      setDeletingForGood({ kind: 'one', item: one });
                    }
                  : undefined
              }
            />
          ))}
        </div>
      )}
      {list.nextCursor !== null && (
        <ShowMore
          loading={loading}
          failed={moreFailed}
          failedText={whyMoreFailed ?? 'More of the trash could not be loaded. Try again.'}
          onClick={showMore}
        />
      )}
      <ConfirmDialog
        open={deletingForGood !== undefined}
        question={confirmText?.question ?? ''}
        confirmLabel={confirmText?.confirmLabel ?? ''}
        busy={deletingForGoodBusy}
        danger
        onConfirm={confirmDeleteForGood}
        onCancel={() => {
          setDeletingForGood(undefined);
        }}
      >
        {confirmText?.description}
      </ConfirmDialog>
      <ConfirmDialog
        open={restoringToTop !== undefined}
        question={restoreToTopText?.question ?? ''}
        confirmLabel={restoreToTopText?.confirmLabel ?? ''}
        onConfirm={() => {
          if (restoringToTop) restore(restoringToTop);
          setRestoringToTop(undefined);
        }}
        onCancel={() => {
          setRestoringToTop(undefined);
        }}
      >
        {restoreToTopText?.description}
      </ConfirmDialog>
      {(note?.kind === 'restored' || note?.kind === 'deleted') && (
        <Toast key={`${note.kind}-${note.item.id}`} onClose={closeNote}>
          <span className="font-medium">{note.item.title}</span>{' '}
          {note.kind === 'restored' ? 'restored' : 'deleted for good'}
        </Toast>
      )}
      {note?.kind === 'emptied' && <Toast onClose={closeNote}>The trash is emptied.</Toast>}
      {note?.kind === 'gone' && <Toast onClose={closeNote}>{note.note}</Toast>}
      {note?.kind === 'failed' && (
        <Toast tone="error" onClose={closeNote}>
          {note.note}
        </Toast>
      )}
    </>
  );
}
