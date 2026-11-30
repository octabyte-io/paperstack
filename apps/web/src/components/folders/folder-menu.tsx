'use client';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@paperstack/ui/components/dropdown-menu';
import { Archive, FolderInput, FolderPlus, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import type { FolderActions } from '@/folder-actions';
import type { Folder } from '@/folder-tree';

/**
 * A folder's ⋯ menu, on its tree branch, its row in the table and beside its title when open: "New
 * folder inside", "Rename", "Move to…", "Export…" and, after a separator, "Delete", each when given. The button's size and look come from `className`
 * (a 40px tap area on phones in the table).
 */
export function FolderMenu({
  folder,
  actions,
  className = '',
}: {
  folder: Folder;
  actions: FolderActions;
  className?: string;
}) {
  const { newInside, rename, move, exportFolder, remove } = actions;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`More actions for ${folder.name}`}
        className={`grid shrink-0 place-items-center rounded-ctl text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50 data-popup-open:bg-hover data-popup-open:text-ink ${className}`}
      >
        <MoreHorizontal aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {newInside && (
          <DropdownMenuItem
            onClick={() => {
              newInside(folder);
            }}
          >
            <FolderPlus aria-hidden strokeWidth={1.75} />
            New folder inside
          </DropdownMenuItem>
        )}
        {rename && (
          <DropdownMenuItem
            onClick={() => {
              rename(folder);
            }}
          >
            <Pencil aria-hidden strokeWidth={1.75} />
            Rename
          </DropdownMenuItem>
        )}
        {move && (
          <DropdownMenuItem
            onClick={() => {
              move(folder);
            }}
          >
            <FolderInput aria-hidden strokeWidth={1.75} />
            Move to…
          </DropdownMenuItem>
        )}
        {exportFolder && (
          <DropdownMenuItem
            onClick={() => {
              exportFolder(folder);
            }}
          >
            <Archive aria-hidden strokeWidth={1.75} />
            Export…
          </DropdownMenuItem>
        )}
        {remove && (newInside ?? rename ?? move ?? exportFolder) && <DropdownMenuSeparator />}
        {remove && (
          <DropdownMenuItem
            danger
            onClick={() => {
              remove(folder);
            }}
          >
            <Trash2 aria-hidden strokeWidth={1.75} />
            Delete
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
