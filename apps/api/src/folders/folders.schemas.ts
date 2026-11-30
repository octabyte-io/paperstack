import { z } from 'zod';
import { folderNameMaxLength } from '../database/schema/index.js';
import { atMost } from '../api-pattern/text-length.js';
import { FolderLevel } from '../sight/folder-level.js';
import { FolderIdInput } from './folder-not-found.js';

/**
 * A folder of the organization: where it sits (`parentId`, `null` at the top) and how many
 * documents it holds.
 */
export const Folder = z
  .object({
    id: z.uuid(),
    /** The folder it sits in; `null` means the top. */
    parentId: z.uuid().nullable(),
    name: z.string(),
    /**
     * Whether only its people with access (and the Owner and Admins) see it, as long as they can
     * see the folder it sits in. A folder that isn't limited follows the folder it sits in.
     */
    limited: z.boolean(),
    /** Documents directly inside, not counting subfolders or the trash. */
    documentCount: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    /** The caller's level in the folder, already lowered by their role. */
    level: FolderLevel,
  })
  .meta({ id: 'Folder' });

export type Folder = z.infer<typeof Folder>;

/**
 * Every folder of the organization the caller can see, at once, sorted by name ignoring case; build the tree from the
 * `parentId`s. `nextCursor` is always `null` for now, but follow it if it isn't: paging may come.
 */
export const FolderList = z
  .object({
    items: z.array(Folder),
    nextCursor: z.string().nullable(),
    /** Documents at the top, in no folder, not counting the trash. */
    topDocumentCount: z.number().int().nonnegative(),
  })
  .meta({ id: 'FolderList' });

export type FolderList = z.infer<typeof FolderList>;

/** A folder name: trimmed, 1 to 255 characters, with no `/` and no control characters. */
const FolderName = z
  .string()
  .trim()
  .min(1, "Folder name can't be empty.")
  .refine((value) => !/[/\p{Cc}]/u.test(value), "Can't contain / or control characters.")
  .pipe(atMost(folderNameMaxLength));

/** The folder something goes in; `null` means the top. */
const ParentId = FolderIdInput.nullable();

/** A new folder: its name and where it goes (`parentId`, `null` for the top). */
export const CreateFolderInput = z.strictObject({
  name: FolderName,
  parentId: ParentId,
});

export type CreateFolderInput = z.infer<typeof CreateFolderInput>;

/**
 * A change to a folder: send only the fields that change; `{}` changes nothing. A new `parentId`
 * moves the folder, with everything in it (`null` moves it to the top).
 */
export const UpdateFolderInput = z.strictObject({
  name: FolderName.optional(),
  parentId: ParentId.optional(),
  /**
   * With a move: moves it even though some people on limited documents inside can't see the new
   * place, taking them off those lists (else `409 people_would_lose_access`).
   */
  trimAccess: z.boolean().optional(),
});

export type UpdateFolderInput = z.infer<typeof UpdateFolderInput>;
