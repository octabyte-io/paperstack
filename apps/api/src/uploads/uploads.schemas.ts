import { z } from 'zod';

/** One type an upload may be. */
const AllowedType = z
  .object({
    /** The MIME type a file of this type is stored and downloaded as. */
    mimeType: z.string(),
    /** Its extensions, lowercase and without the dot, the main one first (`jpg`, `jpeg`). */
    extensions: z.array(z.string()),
  })
  .meta({ id: 'AllowedType' });

/** What an upload may hold, so clients can check a file before sending it. */
export const UploadLimits = z
  .object({
    /** The largest file one upload may hold, in bytes. */
    maxSizeBytes: z.number().int().positive(),
    /** The types an upload may be, or `null` when any file is allowed. */
    allowedTypes: z.array(AllowedType).nullable(),
  })
  .meta({ id: 'UploadLimits' });

export type UploadLimits = z.infer<typeof UploadLimits>;

/** The duplicate check's query: the SHA-256 of the bytes to look for. */
export const DuplicatesQuery = z.strictObject({
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Must be 64 lowercase hex characters.'),
});

export type DuplicatesQuery = z.infer<typeof DuplicatesQuery>;

/** A document already keeping a version with the same bytes, named by its newest such version. */
export const DuplicateMatch = z
  .object({
    documentId: z.uuid(),
    title: z.string(),
    /** The newest of the document's versions holding those bytes. */
    versionNumber: z.number().int().positive(),
    /** Whether that version is the document's current one. */
    isCurrentVersion: z.boolean(),
    /** Whether the document is in the trash. */
    inTrash: z.boolean(),
  })
  .meta({ id: 'DuplicateMatch' });

export type DuplicateMatch = z.infer<typeof DuplicateMatch>;

/**
 * The documents in the organization already keeping a file with these bytes: those in use first,
 * then trashed ones, each newest first, at most 10. Empty means no duplicate.
 */
export const Duplicates = z
  .object({ duplicateOf: z.array(DuplicateMatch) })
  .meta({ id: 'Duplicates' });

export type Duplicates = z.infer<typeof Duplicates>;
