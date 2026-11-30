'use client';

import { useRouter } from 'next/navigation';
import { useMovedToast } from '@/components/folders/use-moved-toast';
import { useTrimConfirm } from '@/components/folders/use-trim-confirm';
import { moveDocument } from '@/document-edit';
import type { Document } from '@/document-list';
import { movedLine, type Place } from '@/folder-picker';
import type { FolderTree } from '@/folder-tree';
import { serverTroubleText } from '@/form-problem';
import { trimWarning } from '@/move-trim';

/**
 * Moving a document to another folder from its details panel: `move(document, to)` moves it and
 * answers why not when it couldn't; once moved (or moved back by Undo) `placed` hears of it, as it
 * now is, and the page's folders load again for their counts. A move that would take people off a
 * limited document asks first ("Priya will lose access to NDA.pdf.", or a plain sentence for
 * someone who doesn't manage it, naming the place from `tree`), and goes ahead on Move anyway. The
 * toast then says "Moved X to Y" with Open folder and Undo, and a document moved back glows
 * (`glow`). Render `toast` once.
 */
export function useDocumentMove({
  tree,
  placed,
  glow,
}: {
  tree: FolderTree;
  placed: (document: Document) => void;
  glow: (id: string) => void;
}) {
  const router = useRouter();
  const moved = useMovedToast();
  const trim = useTrimConfirm();
  const move = (document: Document, to: Place) =>
    moved.move<Document>({
      from: document.folder?.id ?? null,
      to,
      send: async (place) => {
        let outcome = await moveDocument(document.id, place);
        if (outcome.kind === 'losesAccess') {
          const name = place === null ? 'Documents' : (tree.find(place)?.folder.name ?? '');
          if (!(await trim.confirm(trimWarning(outcome.losing, name)))) return { backedOut: true };
          outcome = await moveDocument(document.id, place, true);
        }
        if (outcome.kind === 'saved') return { moved: outcome.document };
        router.refresh();
        // Moving anyway is never refused for taking people off.
        return { why: outcome.kind === 'failed' ? outcome.message : serverTroubleText };
      },
      line: (now) => movedLine(document.title, now.folder ?? undefined),
      placed: (now, undone) => {
        placed(now);
        router.refresh();
        if (undone) glow(now.id);
      },
    });
  return {
    move,
    toast: (
      <>
        {moved.toast}
        {trim.dialog}
      </>
    ),
  };
}
