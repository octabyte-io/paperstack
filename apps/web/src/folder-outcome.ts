import { z } from 'zod';
import type { Folder } from './folder-tree';
import { folderLevels } from './levels';
import { type LosingDocument, losingAccessOf } from './move-trim';
import {
  folderNotAvailableText,
  levelTooLowText,
  notAllowedText,
  Problem,
  troubleText,
} from './form-problem';

/** The longest folder name the api keeps, in characters. */
const folderNameMaxLength = 255;

/**
 * What is wrong with `name` as a folder name, worded to show under the name box, or `undefined`
 * when it is fine. The same rules as the api's: spaces at both ends don't count, 1 to 255
 * characters, no `/` and no control characters.
 */
export function folderNameProblem(name: string): string | undefined {
  const trimmed = name.trim();
  if (trimmed === '') return "Folder name can't be empty.";
  if (Array.from(trimmed).length > folderNameMaxLength)
    return `Folder name can be at most ${String(folderNameMaxLength)} characters.`;
  if (/[/\p{Cc}]/u.test(trimmed)) return "Folder name can't contain / or control characters.";
  return undefined;
}

/** A {@link Folder} as the api answers it, to check an answer really is one. */
const FolderAnswer = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  name: z.string(),
  limited: z.boolean(),
  documentCount: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  level: z.enum(folderLevels),
}) satisfies z.ZodType<Folder>;

/**
 * What came of making, renaming or moving a folder: the folder as saved, or why not, worded to show
 * in the dialog; `reload` when the folders on show are out of date (a folder it names is gone).
 */
export type FolderOutcome =
  { kind: 'saved'; folder: Folder } | { kind: 'refused'; message: string; reload?: true };

/**
 * Turns an answer about one folder (its status and body; status 0 when the api didn't answer) into
 * what the name dialog does next: the folder when the status is `savedStatus`, otherwise one
 * readable message per refusal code, `goneMessage` for a folder that no longer exists.
 */
const folderOutcome =
  (savedStatus: number, goneMessage: string) =>
  (status: number, body: unknown): FolderOutcome => {
    const saved = FolderAnswer.safeParse(body);
    if (status === savedStatus && saved.success) return { kind: 'saved', folder: saved.data };
    const problem = Problem.safeParse(body).data;
    switch (problem?.code) {
      case 'validation_failed':
        return { kind: 'refused', message: problem.errors?.[0]?.message ?? problem.detail };
      case 'folder_name_taken':
      case 'folder_too_deep':
      case 'folder_inside_itself':
      case 'more_people_would_see':
        return { kind: 'refused', message: problem.detail };
      case 'folder_not_found':
        return { kind: 'refused', message: goneMessage, reload: true };
      case 'not_allowed':
        return { kind: 'refused', message: notAllowedText };
      case 'level_too_low':
        return { kind: 'refused', message: levelTooLowText };
      default:
        return { kind: 'refused', message: troubleText(body) };
    }
  };

// A folder that is gone answers the same as one now hidden from the person, so each dialog says
// "isn't available any more" rather than guessing it was deleted.

/** What the New folder dialog does with the answer to `POST /api/v1/folders`. */
export const newFolderOutcome = folderOutcome(201, folderNotAvailableText);

/** What the Rename folder dialog does with the answer to `PATCH /api/v1/folders/:id`. */
export const renamedFolderOutcome = folderOutcome(200, folderNotAvailableText);

/**
 * What came of moving a folder: as {@link FolderOutcome}, or the limited documents inside the move
 * would take people off (`409 people_would_lose_access`), to warn about before moving anyway.
 */
export type MovedFolderOutcome = FolderOutcome | { kind: 'losesAccess'; losing: LosingDocument[] };

const movedOutcome = folderOutcome(200, folderNotAvailableText);

/** What the Move to… dialog does with the answer to moving a folder (`PATCH /api/v1/folders/:id`). */
export const movedFolderOutcome = (status: number, body: unknown): MovedFolderOutcome => {
  const losing = losingAccessOf(body);
  return losing ? { kind: 'losesAccess', losing } : movedOutcome(status, body);
};

/** Where a new folder goes, said under the dialog's title: in `parent`, or at the top. */
export function newFolderPlace(parent: Pick<Folder, 'name'> | undefined): string {
  return parent ? `In ${parent.name}` : 'At the top of Documents';
}
