'use client';

import { Button } from '@paperstack/ui/components/button';
import { PickerDialog } from '@paperstack/ui/components/picker-dialog';
import { PickerList, pickerRowId, PickerSearch } from '@paperstack/ui/components/picker-list';
import { Folder as FolderIcon, FolderPlus, House, LoaderCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type KeyboardEvent, type ReactNode, useId, useState } from 'react';
import { moveFolder } from '@/components/folders/folder-api';
import { LimitedMark } from '@/components/folders/limited-mark';
import { useRecentFolders } from '@/components/folders/recent-folders-provider';
import { useAsking } from '@/components/folders/use-asking';
import { useMovedToast } from '@/components/folders/use-moved-toast';
import { useNewFolder } from '@/components/folders/use-folder-dialogs';
import { useMoveWarning } from '@/components/folders/use-move-warning';
import { useTrimConfirm } from '@/components/folders/use-trim-confirm';
import {
  canPick,
  movedLine,
  type Place,
  type PickerRow,
  pickerKey,
  pickerRows,
  placeKey,
  placeOfKey,
  startOpen,
} from '@/folder-picker';
import { type Folder, type FolderTree, folderTree } from '@/folder-tree';
import type { FolderLevel } from '@/levels';
import { serverTroubleText } from '@/form-problem';
import { moveWarning } from '@/move-warning';
import { trimWarning } from '@/move-trim';

/** The line under the list: where Move here takes the folder, or why it can't go there. */
function footLine(row: PickerRow | undefined, tree: FolderTree): string {
  if (!row) return 'Pick where it goes';
  if (row.blocked) return `Can't move here: ${String(row.note).toLowerCase()}`;
  if (!canPick(row)) return 'It is here now. Pick another place';
  return `Moves to ${row.id === null ? 'Documents' : (tree.find(row.id)?.folder.name ?? '')}`;
}

/**
 * The inside of the Move to… dialog for `folder`: a search box, the whole tree with "Documents (no
 * folder)" first, its current place marked and its own branch greyed, as is every place where the
 * person's level is below Edit (`topLevel` at the top), then New folder (inside the picked row),
 * Cancel and Move here. ↑↓ pick, →← open and close branches, Enter moves.
 */
function MoveFolderForm({
  folder,
  tree,
  topLevel,
  busy,
  error,
  onPick,
  onMove,
  onNewFolder,
  onCancel,
}: {
  folder: Folder;
  tree: FolderTree;
  topLevel: FolderLevel;
  busy: boolean;
  error: string | undefined;
  onPick: () => void;
  onMove: (to: Place) => void;
  onNewFolder: (inside: Place, made: (made: Folder) => void) => void;
  onCancel: () => void;
}) {
  const listId = useId();
  const current = folder.parentId;
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Place>(current);
  const [open, setOpen] = useState(() => startOpen(tree, current));
  const rows = pickerRows(tree, {
    topLabel: 'Documents (no folder)',
    current,
    moving: folder.id,
    open,
    query,
    // A folder lands only where the person may make folders.
    needs: { level: 'edit', top: topLevel },
  });
  const picked = rows.find((row) => row.id === selected);
  const movable = picked !== undefined && canPick(picked) && !busy;
  const select = (place: Place) => {
    setSelected(place);
    onPick();
  };
  const toggle = (id: string, next: boolean) => {
    setOpen((last) => {
      const ids = new Set(last);
      if (next) ids.add(id);
      else ids.delete(id);
      return ids;
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (movable) onMove(selected);
      return;
    }
    // ← and → move the caret while there is text to move it through.
    if (query !== '' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) return;
    const step = pickerKey(rows, selected, event.key);
    if (!step) return;
    event.preventDefault();
    if ('select' in step) select(step.select);
    else toggle(...step.open);
  };

  return (
    <>
      <div className="px-4 pt-3 pb-2">
        <PickerSearch
          value={query}
          onChange={setQuery}
          onKeyDown={onKeyDown}
          listId={listId}
          activeId={picked && pickerRowId(listId, placeKey(picked.id))}
          placeholder="Search folders"
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col px-2">
        <PickerList
          id={listId}
          label="Folders"
          rows={rows.map((row) => ({
            key: placeKey(row.id),
            label: row.name,
            icon: row.id === null ? House : FolderIcon,
            depth: row.depth,
            hasChildren: row.hasChildren,
            open: row.open,
            detail: row.trail,
            mark: row.limited ? <LimitedMark /> : undefined,
            note: row.note,
            muted: row.blocked,
          }))}
          selected={picked && placeKey(picked.id)}
          onSelect={(key) => {
            select(placeOfKey(key));
          }}
          onToggle={toggle}
          onActivate={(key) => {
            const row = rows.find((each) => placeKey(each.id) === key);
            if (row && canPick(row) && !busy) onMove(row.id);
          }}
          empty={`No folder called “${query.trim()}”`}
        />
      </div>
      {error !== undefined && (
        <p role="alert" className="px-4 pt-2 text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <Button
          variant="ghost"
          disabled={busy || picked === undefined || picked.blocked}
          onClick={() => {
            onNewFolder(selected, (made) => {
              setQuery('');
              if (made.parentId !== null) toggle(made.parentId, true);
              select(made.id);
            });
          }}
        >
          <FolderPlus />
          New folder
        </Button>
        <span className="ml-auto" />
        <Button disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={!movable}
          focusableWhenDisabled
          onClick={() => {
            onMove(selected);
          }}
        >
          {busy && <LoaderCircle className="animate-spin" />}
          Move here
        </Button>
        <p className="w-full truncate text-right text-xs text-ink-3">{footLine(picked, tree)}</p>
      </div>
    </>
  );
}

/**
 * Move to…, from any folder's ⋯ menu: `start(folder)` opens a centred glass dialog (a full-height
 * sheet on phones) to pick where the folder goes in `folders`, the organization's folders, limited
 * ones marked with the people icon. A move that changes who sees the folder asks first: fewer
 * people ("Only the people with access to HR will see this."), or more for someone who
 * `seesEverything` (the Owner and Admins); anyone else's widening move gets the api's refusal.
 * Places where the person's level is below Edit (`topLevel` at the top) are greyed out. Once
 * moved, the page's folders load again and the dialog closes when they have, so the folder has
 * already left the open folder's list; a toast then says "Moved X to Y" with Open folder and Undo.
 * A move that would take people off limited documents inside asks once more, a line per document
 * the person sees ("Priya will lose access to NDA.pdf.", or a plain sentence where they don't
 * manage it), and goes ahead on Move anyway. A refusal is said in the dialog, which stays open.
 * Esc or Cancel backs out. Render `view` once.
 */
export function useMoveFolder(
  folders: readonly Folder[],
  seesEverything: boolean,
  topLevel: FolderLevel,
): {
  start: (folder: Folder) => void;
  view: ReactNode;
} {
  const router = useRouter();
  const tree = folderTree(folders);
  const { asking, error, setError, busy, startTransition, start, close } = useAsking<Folder>();
  const moved = useMovedToast();
  const recent = useRecentFolders();
  const [afterNew, setAfterNew] = useState<(made: Folder) => void>();
  const newFolder = useNewFolder((made) => afterNew?.(made));
  const warning = useMoveWarning();
  const trim = useTrimConfirm();

  const move = (folder: Folder, to: Place) => {
    startTransition(async () => {
      const why = await moved.move<Folder>({
        from: folder.parentId,
        to,
        send: async (place) => {
          let outcome = await moveFolder(folder.id, place);
          if (outcome.kind === 'losesAccess') {
            const name = place === null ? 'Documents' : (tree.find(place)?.folder.name ?? '');
            if (!(await trim.confirm(trimWarning(outcome.losing, name))))
              return { backedOut: true };
            outcome = await moveFolder(folder.id, place, true);
          }
          if (outcome.kind === 'saved') return { moved: outcome.folder };
          // Moving anyway is never refused for taking people off.
          if (outcome.kind === 'losesAccess') return { why: serverTroubleText };
          if (outcome.reload) router.refresh();
          return { why: outcome.message };
        },
        line: () => movedLine(folder.name, to === null ? undefined : tree.find(to)?.folder),
        placed: (_, undone) => {
          startTransition(() => {
            if (!undone) {
              close();
              if (to !== null) recent.remember(to);
            }
            router.refresh();
          });
        },
      });
      if (why !== undefined) {
        startTransition(() => {
          setError(why);
        });
      }
    });
  };

  return {
    start,
    view: (
      <>
        <PickerDialog
          open={asking?.open ?? false}
          title="Move to…"
          description={asking && `Folder “${asking.target.name}”`}
          busy={busy}
          onCancel={close}
        >
          {asking && (
            <MoveFolderForm
              // Each opening starts afresh, from the folder's current place.
              key={asking.round}
              folder={asking.target}
              tree={tree}
              topLevel={topLevel}
              busy={busy}
              error={error}
              onPick={() => {
                setError(undefined);
              }}
              onMove={(to) => {
                const { target } = asking;
                const moving = { folder: target.id };
                warning.ask(
                  moveWarning(tree, { name: target.name, moving, to, seesEverything }),
                  () => {
                    move(target, to);
                  },
                );
              }}
              onNewFolder={(inside, made) => {
                setAfterNew(() => made);
                newFolder.start(inside === null ? undefined : tree.find(inside)?.folder);
              }}
              onCancel={close}
            />
          )}
          {/* Inside, so it opens as a dialog on top of this one and Esc closes only it. */}
          {newFolder.dialog}
          {warning.dialog}
          {trim.dialog}
        </PickerDialog>
        {moved.toast}
      </>
    ),
  };
}
