import { Folder } from 'lucide-react';
import Link from 'next/link';
import { documentColumns } from '@/components/documents/document-row';
import { FolderMenu } from '@/components/folders/folder-menu';
import { LimitedMark } from '@/components/folders/limited-mark';
import type { FolderActions } from '@/folder-actions';
import { type Folder as FolderItem, folderAddress } from '@/folder-tree';
import { documentCountLabel } from '@/named-items';

/**
 * One subfolder in the documents table, above the documents: its name with a folder icon, "Folder"
 * as its type and how many documents it holds. The whole row is its name's link, so a click (or
 * Enter on the link) opens the folder as a new step in the browser's history. With `actions` it
 * ends with the folder's ⋯ menu, a 40px tap area on phones.
 */
export function FolderRow({
  folder,
  actions,
}: {
  folder: FolderItem;
  actions?: FolderActions | undefined;
}) {
  const holds = documentCountLabel(folder.documentCount);
  return (
    <div
      role="row"
      data-folder={folder.id}
      className={`relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b border-line px-4 py-3 last:border-b-0 hover:bg-hover sm:px-5 ${documentColumns}`}
    >
      <div role="cell" className="flex min-w-0 items-center gap-3">
        {/* As wide as a document row's page tile, so folder and document titles line up. */}
        <span className="grid w-8 shrink-0 place-items-center">
          <Folder aria-hidden className="size-5 text-accent" strokeWidth={1.75} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <Link
              href={folderAddress(folder.id)}
              title={folder.name}
              className="block min-w-0 truncate font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-accent/50 focus-visible:after:ring-inset"
            >
              {folder.name}
            </Link>
            {folder.limited && <LimitedMark />}
          </div>
          <div className="truncate text-xs text-ink-3 md:hidden">Folder · {holds}</div>
        </div>
      </div>
      <div role="cell" className="hidden text-ink-2 md:block">
        Folder
      </div>
      <div role="cell" className="hidden text-right whitespace-nowrap text-ink-2 md:block">
        {holds}
      </div>
      <div role="cell" className="hidden md:block" />
      <div role="cell" className="hidden md:block" />
      <div role="cell" className="relative z-10 flex justify-end">
        {actions && <FolderMenu folder={folder} actions={actions} className="size-10 md:size-8" />}
      </div>
    </div>
  );
}
