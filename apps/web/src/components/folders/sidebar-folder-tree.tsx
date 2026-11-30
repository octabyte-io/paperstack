'use client';

import { TreeBranch } from '@paperstack/ui/components/tree-branch';
import { Folder as FolderIcon, FolderOpen, Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { FolderMenu } from '@/components/folders/folder-menu';
import { LimitedMark } from '@/components/folders/limited-mark';
import { useFolderActions } from '@/components/folders/use-folder-actions';
import type { FolderActions } from '@/folder-actions';
import { startOpen } from '@/folder-picker';
import { type Folder, type FolderNode, folderAddress, folderTree } from '@/folder-tree';
import { type FolderLevel, reaches } from '@/levels';

/** Which branches are open, and how to open or close one. */
interface Opened {
  has: (id: string) => boolean;
  set: (id: string, open: boolean) => void;
}

function Branch({
  node,
  openId,
  opened,
  actionsFor,
}: {
  node: FolderNode;
  openId?: string | undefined;
  opened: Opened;
  actionsFor: (folder: Folder) => FolderActions | undefined;
}) {
  const { id, name } = node.folder;
  const current = id === openId;
  const actions = actionsFor(node.folder);
  return (
    <TreeBranch
      id={id}
      label={name}
      href={folderAddress(id)}
      icon={current ? FolderOpen : FolderIcon}
      link={Link}
      current={current}
      mark={node.folder.limited && <LimitedMark />}
      open={opened.has(id)}
      onOpenChange={(open) => {
        opened.set(id, open);
      }}
      menu={actions && <FolderMenu folder={node.folder} actions={actions} className="size-6" />}
    >
      {node.children.map((child) => (
        <Branch
          key={child.folder.id}
          node={child}
          openId={openId}
          opened={opened}
          actionsFor={actionsFor}
        />
      ))}
    </TreeBranch>
  );
}

/**
 * The sidebar's "Folders" section: its heading, then the organization's folders as a tree, each
 * level A to Z. The branches down to the open folder (`openId`) open, those opened by hand stay
 * open when another folder opens, and the open folder is
 * highlighted with an open-folder icon. The tree scrolls on its own when it is taller than the room
 * it has. With `canManage`, a "+" by the heading makes a folder in the open folder (at the top
 * when none is open), and each branch's ⋯ menu makes one inside it (opening the branch to show it),
 * renames it or moves it. With `canDelete`, the ⋯ menu also deletes it. Each of these shows only
 * where the person's level allows it too (each folder's `level`, `topLevel` at the top).
 */
export function SidebarFolderTree({
  folders,
  openId,
  canManage,
  canDelete,
  seesEverything,
  topLevel,
}: {
  folders: readonly Folder[];
  openId?: string | undefined;
  canManage: boolean;
  canDelete: boolean;
  /** The person's level at the top, from `/me`. */
  topLevel: FolderLevel;
  /** Whether the person sees everything (the Owner and Admins), so may move a folder to more people. */
  seesEverything: boolean;
}) {
  const tree = folderTree(folders);
  const open = openId === undefined ? undefined : tree.find(openId);
  const [shown, setShown] = useState(() => ({ openId, ids: startOpen(tree, openId ?? null) }));
  // Another folder opening opens the branches down to it, leaving those opened by hand open.
  if (shown.openId !== openId)
    setShown({ openId, ids: startOpen(tree, openId ?? null, shown.ids) });
  const opened: Opened = {
    has: (id) => shown.ids.has(id),
    set: (id, next) => {
      setShown((last) => {
        const ids = new Set(last.ids);
        if (next) ids.add(id);
        else ids.delete(id);
        return { ...last, ids };
      });
    },
  };
  const { newFolder, actionsFor, dialogs } = useFolderActions({
    folders,
    tree,
    openId,
    may: { manage: canManage, delete: canDelete, seeEverything: seesEverything },
    topLevel,
    onMade: (made) => {
      if (made.parentId !== null) opened.set(made.parentId, true);
    },
  });
  return (
    <section className="mt-5 flex min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 pr-1 pb-1 pl-2.5">
        <h2 className="text-xs font-medium tracking-wide text-ink-3 uppercase">Folders</h2>
        {canManage && reaches(open?.folder.level ?? topLevel, 'edit') && (
          <button
            type="button"
            aria-label={open ? `New folder in ${open.folder.name}` : 'New folder at the top'}
            title="New folder"
            onClick={() => {
              newFolder(open?.folder);
            }}
            className="grid size-6 place-items-center rounded-ctl text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <Plus aria-hidden className="size-4" />
          </button>
        )}
      </div>
      <nav aria-label="Folders" className="min-h-0 overflow-y-auto">
        {tree.top.length === 0 ? (
          <p className="px-2.5 py-1.5 text-sm text-ink-3">No folders yet</p>
        ) : (
          <ul className="space-y-0.5">
            {tree.top.map((node) => (
              <Branch
                key={node.folder.id}
                node={node}
                openId={openId}
                opened={opened}
                actionsFor={actionsFor}
              />
            ))}
          </ul>
        )}
      </nav>
      {dialogs}
    </section>
  );
}
