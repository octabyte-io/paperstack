import { z } from 'zod';

/** The backup format number (ADR 0135): a new layout a restore must read differently raises it. */
export const backupFormat = 1;

/** What every backup's `manifest.json` says, whatever its format: enough to name what can read it. */
export const anyManifest = z.object({ format: z.number(), version: z.string() });

/** The `manifest.json` of a backup of this format. */
export const manifestSchema = z.object({
  format: z.literal(backupFormat),
  version: z.string(),
  madeAt: z.iso.datetime(),
  /** When the newest core migration the backed-up database ran was made, or null before any. */
  newestCoreMigrationAt: z.iso.datetime().nullable(),
  storage: z.enum(['local', 's3']),
  /** Whether the stored files are in the backup, or left out (a backup without files, ADR 0146). */
  files: z.enum(['included', 'left out']),
  counts: z.object({
    organizations: z.number(),
    users: z.number(),
    documents: z.number(),
    versions: z.number(),
    versionFileBytes: z.number(),
    thumbnails: z.number(),
    logos: z.number(),
    plugins: z.array(z.object({ name: z.string(), version: z.string() })),
    ocrLanguageFiles: z.number(),
  }),
  secretsKeyFingerprint: z.string(),
});

/** A backup's manifest, of this format. */
export type BackupManifest = z.infer<typeof manifestSchema>;

/** `missing-files.json`: each file the backup found missing or damaged while copying. */
export const missingFilesSchema = z.array(
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('version'),
      storageKey: z.string(),
      document: z.string(),
      version: z.number(),
      problem: z.enum(['missing', 'damaged']),
    }),
    z.object({
      kind: z.literal('thumbnail'),
      storageKey: z.string(),
      document: z.string(),
      version: z.number(),
      problem: z.enum(['missing', 'damaged']),
    }),
    z.object({
      kind: z.literal('logo'),
      storageKey: z.string(),
      organization: z.string(),
      problem: z.enum(['missing', 'damaged']),
    }),
  ]),
);

/**
 * `stored-files.json`, in a backup without files in place of `files/`: every stored file the
 * database copy names, by storage key, with its SHA-256 where the database knows it (a version's
 * file; a thumbnail's or logo's is null).
 */
export const storedFilesSchema = z.array(
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('version'),
      storageKey: z.string(),
      sha256: z.string(),
      document: z.string(),
      version: z.number(),
    }),
    z.object({
      kind: z.literal('thumbnail'),
      storageKey: z.string(),
      sha256: z.null(),
      document: z.string(),
      version: z.number(),
    }),
    z.object({
      kind: z.literal('logo'),
      storageKey: z.string(),
      sha256: z.null(),
      organization: z.string(),
    }),
  ]),
);

/** One file a backup without files lists. */
export type StoredFile = z.infer<typeof storedFilesSchema>[number];
