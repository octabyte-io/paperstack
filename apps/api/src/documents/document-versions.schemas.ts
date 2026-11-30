import { z } from 'zod';
import { listCursor, PageLimit } from '../api-pattern/list-page.js';
import { UserRef } from './user-ref.js';

/**
 * One version of a document, as its history shows it: addressed by its number (see the ADR on
 * addressing versions by number), with the name its file was uploaded under.
 */
const Version = z
  .object({
    /** 1 for the first file, then one more for each version added. */
    number: z.number().int().positive(),
    /** The name the file was uploaded under, with its extension. */
    fileName: z.string(),
    mimeType: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    /** SHA-256 of the stored bytes, 64 lowercase hex characters. */
    sha256: z.string(),
    /** What changed, one line; empty means none (always so for the first version). */
    changeNote: z.string(),
    /** The number of the older version this one's file is a copy of (restored); `null` if uploaded. */
    restoredFrom: z.number().int().positive().nullable(),
    createdAt: z.iso.datetime(),
    createdBy: UserRef,
  })
  .meta({ id: 'Version' });

/** One page of a document's history, newest first; `nextCursor` is `null` on the last page. */
export const VersionPage = z
  .object({
    items: z.array(Version),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: 'VersionPage' });

export type VersionPage = z.infer<typeof VersionPage>;

/** Where a page of a document's history ends: the last version's number. */
export const versionCursor = listCursor(z.strictObject({ number: z.number().int().positive() }));

/** The history's query: where to go on from (`cursor`, from the previous page) and how many to send. */
export const VersionListQuery = z.strictObject({
  cursor: versionCursor.Cursor.optional(),
  limit: PageLimit,
});

export type VersionListQuery = z.infer<typeof VersionListQuery>;
