import { asc, count, eq, sql, sum } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  documents,
  documentVersions,
  installedPlugins,
  organizations,
  users,
} from '../database/schema/index.js';
import { logoKey } from '../storage/storage-keys.js';

/** One stored file the database copy names, with what a person knows it by. */
export type NamedFile =
  | { kind: 'version'; storageKey: string; sha256: string; document: string; version: number }
  | { kind: 'thumbnail'; storageKey: string; document: string; version: number }
  | { kind: 'logo'; storageKey: string; organization: string };

/** What the database copy holds, counted for the manifest. */
export interface DatabaseCounts {
  organizations: number;
  users: number;
  documents: number;
  versions: number;
  /** The bytes of every version's file, as their rows give them. */
  versionFileBytes: number;
  thumbnails: number;
  logos: number;
  /** Each installed plugin's name and version (once, however many organizations have it). */
  plugins: { name: string; version: string }[];
}

/** What a backup reads from its database copy's moment, besides the copy itself. */
export interface BackupPicture {
  /** Every stored file the copy names, by storage key. */
  files: NamedFile[];
  counts: DatabaseCounts;
  /** When the newest core migration the database ran was made, or nothing before any ran. */
  newestCoreMigrationAt: string | undefined;
  /** Every organization, for its "Backup made" entry. */
  organizationIds: string[];
}

/**
 * Reads the backup's picture through `db`, a connection inside the transaction whose moment the
 * database copy shares (ADR 0129): every version's file, every thumbnail, every logo, and the counts.
 */
export async function readBackupPicture(db: NodePgDatabase): Promise<BackupPicture> {
  const versions = await db
    .select({
      storageKey: documentVersions.storageKey,
      sha256: documentVersions.sha256,
      thumbnailKey: documentVersions.thumbnailKey,
      version: documentVersions.versionNumber,
      document: documents.title,
    })
    .from(documentVersions)
    .innerJoin(documents, eq(documents.id, documentVersions.documentId));
  const logos = await db
    .select({ id: organizations.id, name: organizations.name, logoId: organizations.logoId })
    .from(organizations)
    .orderBy(asc(organizations.id));
  const files: NamedFile[] = [
    ...versions.flatMap(({ storageKey, sha256, thumbnailKey, version, document }) => [
      { kind: 'version' as const, storageKey, sha256, document, version },
      ...(thumbnailKey === null
        ? []
        : [{ kind: 'thumbnail' as const, storageKey: thumbnailKey, document, version }]),
    ]),
    ...logos.flatMap(({ id, name, logoId }) =>
      logoId === null
        ? []
        : [{ kind: 'logo' as const, storageKey: logoKey(id, logoId), organization: name }],
    ),
  ].sort((a, b) => (a.storageKey < b.storageKey ? -1 : a.storageKey > b.storageKey ? 1 : 0));
  return {
    files,
    counts: await countsOf(db, files, logos.length),
    newestCoreMigrationAt: await newestCoreMigrationAt(db),
    organizationIds: logos.map(({ id }) => id),
  };
}

async function countsOf(
  db: NodePgDatabase,
  files: readonly NamedFile[],
  organizationCount: number,
): Promise<DatabaseCounts> {
  const [people] = await db.select({ count: count() }).from(users);
  const [held] = await db.select({ count: count() }).from(documents);
  const [stored] = await db
    .select({ count: count(), bytes: sum(documentVersions.sizeBytes).mapWith(Number) })
    .from(documentVersions);
  const plugins = await db
    .selectDistinct({ name: installedPlugins.name, version: installedPlugins.version })
    .from(installedPlugins)
    .orderBy(asc(installedPlugins.name), asc(installedPlugins.version));
  const kinds = (kind: NamedFile['kind']) => files.filter((file) => file.kind === kind).length;
  return {
    organizations: organizationCount,
    users: people?.count ?? 0,
    documents: held?.count ?? 0,
    versions: stored?.count ?? 0,
    versionFileBytes: stored?.bytes ?? 0,
    thumbnails: kinds('thumbnail'),
    logos: kinds('logo'),
    plugins,
  };
}

/** When the newest core migration in the database was made, as Drizzle keeps it. */
async function newestCoreMigrationAt(db: NodePgDatabase): Promise<string | undefined> {
  const { rows } = await db.execute<{ at: string | null }>(
    sql`select max(created_at)::text as at from drizzle.__drizzle_migrations`,
  );
  const at = rows[0]?.at;
  return at === null || at === undefined ? undefined : new Date(Number(at)).toISOString();
}
