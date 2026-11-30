'use client';

import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { NameDialog } from '@paperstack/ui/components/name-dialog';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { runApiAction } from '@/components/api-action';
import { createFolder, renameFolder } from '@/components/folders/folder-api';
import { useAsking } from '@/components/folders/use-asking';
import { deletedFolderOutcome, deleteFolderQuestion, placeAfterDelete } from '@/folder-delete';
import { folderNameProblem, type FolderOutcome, newFolderPlace } from '@/folder-outcome';
import type { Folder, FolderTree } from '@/folder-tree';

/** A dialog asking for a folder name, opened by `start(target)`, rendered as `dialog`. */
interface FolderDialog<Target> {
  start: (target: Target) => void;
  dialog: ReactNode;
}

/**
 * A name dialog for one folder action. The name is checked before `send` gets it, trimmed; a
 * refusal is said in the dialog, which stays open. Once saved, the page's folders load again, and
 * the dialog closes only when they have, so the change already shows in the tree, trail, table and
 * title. `onSaved` hears of each folder saved.
 */
function useFolderNameDialog<Target>(dialog: {
  title: string;
  confirmLabel: string;
  description?: (target: Target) => string;
  initialName?: (target: Target) => string;
  send: (target: Target, name: string) => Promise<FolderOutcome>;
  onSaved?: ((folder: Folder) => void) | undefined;
}): FolderDialog<Target> {
  const router = useRouter();
  const { asking, error, setError, busy, startTransition, start, close } = useAsking<Target>();

  const submit = (name: string) => {
    const problem = folderNameProblem(name);
    if (problem !== undefined) {
      setError(problem);
      return;
    }
    if (!asking) return;
    startTransition(async () => {
      const outcome = await dialog.send(asking.target, name.trim());
      startTransition(() => {
        if (outcome.kind === 'saved') {
          dialog.onSaved?.(outcome.folder);
          close();
        } else setError(outcome.message);
        if (outcome.kind === 'saved' || outcome.reload) router.refresh();
      });
    });
  };

  return {
    start,
    dialog: (
      <NameDialog
        open={asking?.open ?? false}
        title={dialog.title}
        description={asking && dialog.description?.(asking.target)}
        initialName={asking && dialog.initialName?.(asking.target)}
        confirmLabel={dialog.confirmLabel}
        busy={busy}
        error={error}
        onEdit={() => {
          setError(undefined);
        }}
        onSubmit={submit}
        onCancel={close}
      />
    ),
  };
}

/**
 * New folder, from wherever it starts (the New menu, the sidebar's "+", a ⋯ menu): `start(parent)`
 * opens the dialog for a folder inside `parent` (at the top for none). `onMade` hears of each
 * folder made.
 */
export function useNewFolder(onMade?: (folder: Folder) => void): FolderDialog<Folder | undefined> {
  return useFolderNameDialog<Folder | undefined>({
    title: 'New folder',
    confirmLabel: 'Create',
    description: newFolderPlace,
    send: (parent, name) => createFolder(name, parent?.id ?? null),
    onSaved: onMade,
  });
}

/**
 * Rename, from any folder's ⋯ menu: `start(folder)` opens the dialog on the folder's current name.
 */
export function useRenameFolder(): FolderDialog<Folder> {
  return useFolderNameDialog<Folder>({
    title: 'Rename folder',
    confirmLabel: 'Rename',
    initialName: (folder) => folder.name,
    send: (folder, name) => renameFolder(folder.id, name),
  });
}

/**
 * Delete, from any folder's ⋯ menu: `start(folder)` asks first, with what else goes (its
 * subfolders, and its documents to the trash) counted from `tree`. Once deleted, a page showing
 * the folder or one inside it (`openId`) goes up to its parent; otherwise the page loads again. A
 * refusal is said in the question, which stays open.
 */
export function useDeleteFolder(
  tree: FolderTree,
  openId: string | undefined,
): FolderDialog<Folder> {
  const router = useRouter();
  const { asking, error, setError, busy, startTransition, start, close } = useAsking<Folder>();
  const node = asking && tree.find(asking.target.id);

  const confirm = () => {
    if (!node) return;
    startTransition(async () => {
      const outcome = await runApiAction(
        (api) => api.DELETE('/api/v1/folders/{id}', { params: { path: { id: node.folder.id } } }),
        deletedFolderOutcome,
      );
      startTransition(() => {
        if (outcome.kind === 'refused') {
          setError(outcome.message);
          if (outcome.reload) router.refresh();
          return;
        }
        close();
        const next = placeAfterDelete(node, openId);
        if (next === undefined) router.refresh();
        else router.push(next);
      });
    });
  };

  const { question, consequence } = node ? deleteFolderQuestion(node) : { question: '' };
  return {
    start,
    dialog: (
      <ConfirmDialog
        open={asking?.open ?? false}
        question={question}
        confirmLabel="Delete"
        danger
        busy={busy}
        onConfirm={confirm}
        onCancel={close}
      >
        {consequence}
        {error && (
          <p role="alert" className="mt-2 text-danger">
            {error}
          </p>
        )}
      </ConfirmDialog>
    ),
  };
}
