'use client';

import { buttonVariants } from '@paperstack/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@paperstack/ui/components/dropdown-menu';
import { ChevronDown, FolderPlus, Plus, Upload } from 'lucide-react';

/** What the New menu offers, each left out when the person may not do it. */
export interface NewActions {
  /** Starts a new folder in the open folder (or at the top). */
  newFolder?: (() => void) | undefined;
  /** Opens the file picker for files to upload into `to`, the place on show. */
  upload?: { to: string; pick: () => void } | undefined;
}

function NewItems({ newFolder, upload }: NewActions) {
  return (
    <>
      {newFolder && (
        <DropdownMenuItem onClick={newFolder}>
          <FolderPlus aria-hidden strokeWidth={1.75} />
          New folder
        </DropdownMenuItem>
      )}
      {upload && (
        <DropdownMenuItem onClick={upload.pick}>
          <Upload aria-hidden strokeWidth={1.75} />
          <span className="truncate">Upload to {upload.to}</span>
        </DropdownMenuItem>
      )}
    </>
  );
}

const roundButton =
  'fixed right-4 bottom-[calc(var(--upload-sheet-height,0px)+var(--export-tray-height,0px)+1rem)] z-30 size-14 rounded-2xl shadow-xl md:hidden';

/**
 * The primary "New ▾" button in the page header, or with `round` the floating round "+" that takes
 * its place on phones, in thumb reach: both open the menu of what can be added here. Later actions
 * join {@link NewActions}.
 */
export function NewMenu({ actions, round = false }: { actions: NewActions; round?: boolean }) {
  return (
    <DropdownMenu>
      {round ? (
        <DropdownMenuTrigger
          aria-label="New"
          className={buttonVariants({ variant: 'primary', size: 'icon', className: roundButton })}
        >
          <Plus aria-hidden className="size-6" />
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger
          className={buttonVariants({ variant: 'primary', className: 'hidden md:inline-flex' })}
        >
          <Plus aria-hidden />
          New
          <ChevronDown aria-hidden className="-mr-1 opacity-80" />
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent side={round ? 'top' : 'bottom'} align="end">
        <NewItems {...actions} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
