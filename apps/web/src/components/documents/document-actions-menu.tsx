'use client';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@paperstack/ui/components/dropdown-menu';
import { Download, Trash2 } from 'lucide-react';
import type { ReactElement } from 'react';
import { trashDocument } from '@/components/documents/move-to-trash';
import { MoreMenuTrigger } from '@/components/more-menu-trigger';
import { downloadAddress } from '@/document-download';
import type { MoveToTrashOutcome } from '@/document-trash';

/**
 * The details panel header's ⋯ menu on the document `documentId`: Download (given `canDownload`),
 * then the plugins' action items (`pluginItems`), then Move to trash in red (given `onTrash`, which
 * hears what came of it). Move to trash moves it at once, as from the row menu, the usual Undo
 * toast following. Left out when it would hold nothing.
 */
export function DocumentActionsMenu({
  documentId,
  canDownload,
  pluginItems,
  onTrash,
}: {
  documentId: string;
  canDownload: boolean;
  pluginItems: readonly ReactElement[];
  onTrash?: ((outcome: MoveToTrashOutcome) => void) | undefined;
}) {
  if (!canDownload && pluginItems.length === 0 && !onTrash) return null;
  return (
    <DropdownMenu>
      <MoreMenuTrigger label="More" size="header" />
      <DropdownMenuContent align="end" className="min-w-56">
        {canDownload && (
          <DropdownMenuItem render={<a href={downloadAddress(documentId)} download />}>
            <Download aria-hidden strokeWidth={1.75} />
            Download
          </DropdownMenuItem>
        )}
        {pluginItems}
        {onTrash && (
          <>
            {(canDownload || pluginItems.length > 0) && <DropdownMenuSeparator />}
            <DropdownMenuItem
              danger
              onClick={() => {
                void trashDocument(documentId).then(onTrash);
              }}
            >
              <Trash2 aria-hidden strokeWidth={1.75} />
              Move to trash
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
