import { counted, folderAddress, type FolderNode } from './folder-tree';
import { levelTooLowText, notAllowedText, Problem, troubleText } from './form-problem';

/** Every folder inside `node`, at any depth, not counting `node` itself. */
function inside(node: FolderNode): FolderNode[] {
  return node.children.flatMap((child) => [child, ...inside(child)]);
}

/**
 * What to ask before deleting the folder of `node`: the question, and what else happens, counted
 * at any depth from the folder list ("Its 2 subfolders are deleted too, and its 40 documents move
 * to the trash."); nothing more for an empty folder. The folder list holds only what the person
 * can see, so the counts never include a folder hidden from them.
 */
export function deleteFolderQuestion(node: FolderNode): { question: string; consequence?: string } {
  const question = `Delete folder '${node.folder.name}'?`;
  const subfolders = inside(node);
  const documents = [node, ...subfolders].reduce(
    (sum, { folder }) => sum + folder.documentCount,
    0,
  );
  const parts: string[] = [];
  if (subfolders.length > 0) {
    const are = subfolders.length === 1 ? 'is' : 'are';
    parts.push(`${counted(subfolders.length, 'subfolder', 'subfolders')} ${are} deleted too`);
  }
  if (documents > 0) {
    const move = documents === 1 ? 'moves' : 'move';
    parts.push(`${counted(documents, 'document', 'documents')} ${move} to the trash`);
  }
  if (parts.length === 0) return { question };
  return { question, consequence: `Its ${parts.join(', and its ')}.` };
}

/**
 * Where the page goes once the folder of `node` is deleted, when the open folder (`openId`) was it
 * or inside it: up to the deleted folder's parent, or the top. Nothing when the page can stay.
 */
export function placeAfterDelete(node: FolderNode, openId: string | undefined): string | undefined {
  if (openId === undefined) return;
  if (openId !== node.folder.id && !inside(node).some(({ folder }) => folder.id === openId)) return;
  return node.parent ? folderAddress(node.parent.folder.id) : '/';
}

/**
 * What came of deleting a folder: done, or why not, worded to show in the question; `reload` when
 * the folders on show are out of date (the folder is gone already).
 */
export type DeletedFolderOutcome =
  { kind: 'deleted' } | { kind: 'refused'; message: string; reload?: true };

/** Turns the answer to `DELETE /api/v1/folders/:id` (status 0 when none came) into what happens. */
export function deletedFolderOutcome(status: number, body: unknown): DeletedFolderOutcome {
  if (status === 204) return { kind: 'deleted' };
  const problem = Problem.safeParse(body).data;
  switch (problem?.code) {
    case 'folder_not_found':
      return {
        kind: 'refused',
        message: 'This folder no longer exists. It may have been deleted.',
        reload: true,
      };
    case 'not_allowed':
      return { kind: 'refused', message: notAllowedText };
    case 'level_too_low':
      return { kind: 'refused', message: levelTooLowText };
    case 'folder_holds_hidden':
      return { kind: 'refused', message: problem.detail };
    default:
      return { kind: 'refused', message: troubleText(body) };
  }
}
