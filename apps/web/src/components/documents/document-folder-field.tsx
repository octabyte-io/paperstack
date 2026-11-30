'use client';

import { PickerList, pickerRowId, PickerSearch } from '@paperstack/ui/components/picker-list';
import { ChevronDown, Folder as FolderIcon, FolderPlus, House, LoaderCircle } from 'lucide-react';
import { type KeyboardEvent, useId, useState } from 'react';
import { createFolder } from '@/components/folders/folder-api';
import { TrailStep } from '@/components/folders/folder-trail';
import { LimitedMark } from '@/components/folders/limited-mark';
import { useMoveWarning } from '@/components/folders/use-move-warning';
import { useRecentFolders } from '@/components/folders/recent-folders-provider';
import type { Document } from '@/document-list';
import { type DocumentPick, documentPickerOptions, folderField } from '@/document-move';
import { type Place, placeKey } from '@/folder-picker';
import type { FolderTree } from '@/folder-tree';
import type { FolderLevel } from '@/levels';
import { moveWarning } from '@/move-warning';

const icons = { top: House, folder: FolderIcon, new: FolderPlus };

/** The folder's trail as the field shows it: faded steps above, the folder itself in full. */
function Trail({ path }: { path: readonly string[] }) {
  if (path.length === 0) return <span className="text-ink-2">No folder</span>;
  return (
    <span className="flex min-w-0 items-center gap-1">
      {path.map((name, index) => (
        <TrailStep
          // The same name can show twice on one trail.
          key={`${String(index)}-${name}`}
          first={index === 0}
          className={index === path.length - 1 ? 'shrink-0 font-medium' : 'shrink text-ink-3'}
        >
          <span className="truncate">{name}</span>
        </TrailStep>
      ))}
    </span>
  );
}

/**
 * The in-place glass list under the folder field (or, with `className`, the list as the Move to
 * folder… dialog holds it): a search box, the folders last filed into
 * (Recent, as they were when it opened), "No folder", then every folder indented as a tree, or the
 * folders found and New folder "…" while searching; places where the person's level is below
 * Upload (`topLevel` at the top) are greyed out and can't be picked. One click, or ↑↓ and Enter,
 * picks at once; Esc closes it (and not the panel).
 */
export function FolderPickList({
  tree,
  topLevel,
  current,
  recent,
  busy,
  onPick,
  onClose,
  className = 'mt-1.5 max-h-80 rounded-pop glass-strong p-1.5 shadow-xl',
}: {
  tree: FolderTree;
  topLevel: FolderLevel;
  current: Place;
  recent: readonly string[];
  busy: boolean;
  onPick: (pick: DocumentPick) => void;
  onClose: () => void;
  className?: string;
}) {
  const listId = useId();
  const [query, setQuery] = useState('');
  const options = documentPickerOptions(tree, { current, query, recent, topLevel });
  const [active, setActive] = useState<string>(placeKey(current));
  const at = Math.max(
    options.findIndex((option) => option.key === active),
    0,
  );
  const picked = options[at];
  const choose = (key: string | undefined) => {
    const pick = options.find((option) => option.key === key)?.pick;
    if (pick && !busy) onPick(pick);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.nativeEvent.stopImmediatePropagation(); // The panel hears Esc on the document.
      onClose();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (event.key === 'Enter') choose(picked?.key);
    else if (step !== undefined) {
      const next = options[Math.min(Math.max(at + step, 0), options.length - 1)];
      if (next) setActive(next.key);
    } else return;
    event.preventDefault();
  };
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <PickerSearch
        value={query}
        onChange={(value) => {
          setQuery(value);
          setActive('');
        }}
        onKeyDown={onKeyDown}
        listId={listId}
        activeId={picked && pickerRowId(listId, picked.key)}
        placeholder="Find or create a folder"
      />
      <PickerList
        id={listId}
        label="Folders"
        rows={options.map((option) => ({
          key: option.key,
          label: option.label,
          icon: icons[option.icon],
          depth: option.depth,
          detail: option.trail,
          mark: option.limited === true ? <LimitedMark /> : undefined,
          note: option.note,
          muted: option.muted,
          heading: option.heading,
        }))}
        selected={picked?.key}
        onSelect={choose}
        onToggle={() => undefined}
        onActivate={choose}
        empty={`No folder called “${query.trim()}”`}
      />
      {busy && (
        <p role="status" className="flex items-center gap-1.5 px-1 text-xs text-ink-3">
          <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
          Moving…
        </p>
      )}
    </div>
  );
}

/**
 * Moving `document` to the folder picked in a folder list, the details panel's way: a move that
 * changes who sees it asks first (`moveWarning`; a limited document keeps its own list, so the
 * api warns instead), New folder "…" makes the folder first (`folderMade` hears of it, and also
 * when the folder it was going in isn't available any more), then `move(folderId)` moves it and
 * answers why not when it couldn't, kept as `error`. Once moved, `onMoved` hears of it and the
 * folder joins the recent ones. Render `dialog` once, inside the pop-up the list is in.
 */
export function useFolderPick({
  document,
  tree,
  seesEverything,
  move,
  folderMade,
  onMoved,
}: {
  document: Document;
  tree: FolderTree;
  seesEverything: boolean;
  move: (folderId: Place) => Promise<string | undefined>;
  folderMade: () => void;
  onMoved: () => void;
}) {
  const recent = useRecentFolders();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const current = document.folder?.id ?? null;
  const warning = useMoveWarning();

  const pick = async (choice: DocumentPick) => {
    setBusy(true);
    setError(undefined);
    let to: Place;
    if ('create' in choice) {
      const made = await createFolder(choice.create.name, choice.create.parentId);
      if (made.kind === 'refused') {
        setBusy(false);
        setError(made.message);
        if (made.reload) folderMade();
        return;
      }
      folderMade();
      to = made.folder.id;
    } else to = choice.move;
    const why = await move(to);
    setBusy(false);
    if (why !== undefined) {
      setError(why);
      return;
    }
    onMoved();
    if (to !== null) recent.remember(to);
  };

  const choose = (choice: DocumentPick) => {
    // A new folder follows the one it is made in, so it lands with that folder's access.
    const to = 'create' in choice ? choice.create.parentId : choice.move;
    // A limited document keeps its own list: the api warns if the move takes people off it.
    const asked = document.limited
      ? undefined
      : moveWarning(tree, {
          name: document.title,
          moving: { documentIn: current },
          to,
          seesEverything,
        });
    const where = 'create' in choice ? choice.create.name : undefined;
    warning.ask(
      asked && (where ? { ...asked, question: `Move “${document.title}” to ${where}?` } : asked),
      () => {
        void pick(choice);
      },
    );
  };

  return {
    busy,
    error,
    clearError: () => {
      setError(undefined);
    },
    choose,
    dialog: warning.dialog,
  };
}

/**
 * The details panel's Folder field: the trail down to the document's folder ("Clients › Acme Corp
 * › Contracts"), or "No folder". For someone who may move the document (`canMove`) it opens an
 * in-place list under it to pick another folder, greying out where their level is below Upload
 * (`topLevel` at the top); `move(folderId)` moves the document and answers why not when it couldn't.
 * Choosing New folder "…" makes the folder first (`folderMade` hears of it, and also when the folder
 * it was going in isn't available any more, so the page's folders load again). Anyone else sees
 * the field without the list.
 */
export function DocumentFolderField({
  document,
  tree,
  topLevel,
  canMove,
  seesEverything,
  move,
  folderMade,
}: {
  document: Document;
  tree: FolderTree;
  topLevel: FolderLevel;
  canMove: boolean;
  seesEverything: boolean;
  move: (folderId: Place) => Promise<string | undefined>;
  folderMade: () => void;
}) {
  const [open, setOpen] = useState(false);
  const recent = useRecentFolders();
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const field = folderField(tree, document.folder, canMove);
  const current = document.folder?.id ?? null;
  const pick = useFolderPick({
    document,
    tree,
    seesEverything,
    move,
    folderMade,
    onMoved: () => {
      setOpen(false);
    },
  });
  const { busy, error } = pick;

  return (
    <section aria-label="Folder" className="mt-4 text-sm">
      <h3 className="mb-1 text-xs font-medium tracking-wide text-ink-3 uppercase">Folder</h3>
      {field.opens ? (
        <button
          type="button"
          aria-haspopup="tree"
          aria-expanded={open}
          onClick={() => {
            pick.clearError();
            setRecentIds(recent.ids());
            setOpen((last) => !last);
          }}
          className={`flex h-10 w-full items-center gap-2 rounded-ctl border bg-surface px-2.5 text-left hover:bg-hover ${open ? 'border-accent ring-2 ring-accent/30' : 'border-line'}`}
        >
          <FolderIcon aria-hidden className="size-4 shrink-0 text-accent" strokeWidth={1.75} />
          <Trail path={field.trail} />
          <ChevronDown
            aria-hidden
            className={`ml-auto size-4 shrink-0 text-ink-3 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
          />
        </button>
      ) : (
        <p className="flex h-10 items-center gap-2 px-1">
          <FolderIcon aria-hidden className="size-4 shrink-0 text-accent" strokeWidth={1.75} />
          <Trail path={field.trail} />
        </p>
      )}
      {open && field.opens && (
        <FolderPickList
          tree={tree}
          topLevel={topLevel}
          current={current}
          recent={recentIds}
          busy={busy}
          onPick={pick.choose}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
      {error !== undefined && (
        <p role="alert" className="mt-1.5 text-sm text-danger">
          {error}
        </p>
      )}
      {pick.dialog}
    </section>
  );
}
