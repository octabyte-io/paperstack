'use client';

import { Toast } from '@paperstack/ui/components/toast';
import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import {
  type BulkNote,
  type BulkOutcome,
  createAndAddTag,
  runBulkChange,
  saveBulkTags,
} from '@/bulk-tags';
import type { Document } from '@/document-list';
import type { TagChange } from '@/document-tags';

/**
 * Bulk tag changes on the `selected` rows, one at a time (see `runBulkChange`): each shows on the
 * rows through `show`, and a failed one drops the documents someone else removed meanwhile from
 * the selection through `drop`; then a toast says what came of it. `create` makes a new tag and
 * then adds it the same way; its rows change once the api has answered.
 */
export function useBulkTagging({
  selected,
  show,
  drop,
}: {
  selected: readonly Document[];
  show: (documents: readonly Document[]) => void;
  drop: (gone: readonly string[]) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<BulkNote>();
  const run = async (save: (documentIds: string[]) => Promise<BulkOutcome>, change?: TagChange) => {
    if (busy || selected.length === 0) return;
    setBusy(true);
    setNote(undefined);
    const shown = await runBulkChange(selected, save, { show, drop }, change);
    // The sidebar's most-used tags count these documents now (or no more).
    if (shown.tone === 'success') router.refresh();
    setNote(shown);
    setBusy(false);
  };
  const apply = (change: TagChange) => run((ids) => saveBulkTags(ids, change), change);
  const create = (name: string) => run((ids) => createAndAddTag(ids, name));
  const closeNote = useCallback(() => {
    setNote(undefined);
  }, []);
  const toast = note && (
    <Toast key={note.text} tone={note.tone} onClose={closeNote}>
      {note.text}
    </Toast>
  );
  return { busy, apply, create, toast };
}
