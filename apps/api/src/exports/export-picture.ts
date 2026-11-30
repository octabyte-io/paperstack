import { and, asc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Queryable } from '../database/database.js';
import {
  documents,
  documentVersions,
  type exportVersionChoices,
  folders,
  organizations,
} from '../database/schema/index.js';
import { documentAccessOf, inUse } from '../documents/document-in-use.js';
import { reaches } from '../sight/levels.js';
import type { Sight } from '../sight/sight.js';
import { textsOf, type VersionTexts } from './export-version-texts.js';

// The frozen picture of an export (ADR 0142): everything the archive needs, read in one go through
// one snapshot, before the first byte of the ZIP is written. Only what the person sees is ever in
// it: limited documents and folders hidden from them are never read into it at all.

/**
 * One folder of the export, each before its sub-folders, sisters in name order. A folder with no
 * parent sits straight in `files/`: the exported folder, or a top folder of the organization or of
 * a selection.
 */
interface PictureFolder {
  id: string;
  /** The folder it sits in inside the export; `null` when it sits straight in `files/`. */
  parentId: string | null;
  name: string;
  /**
   * Whether it is a folder in the ZIP. Only a selection has folders that are not: those above
   * nothing but documents left out, named only in `left out.csv`.
   */
  inZip: boolean;
}

/** A version of a document as stored. */
interface StoredVersion {
  id: string;
  number: number;
  /** The name it was uploaded under; only its extension is used for the name in the ZIP. */
  fileName: string;
  storageKey: string;
  sizeBytes: number;
  sha256: string;
}

/**
 * One version of a document that goes in, as stored, with its texts that hold words (each a file
 * under `text/`), or why it has none.
 */
type PictureVersion = StoredVersion & VersionTexts;

/** A document that goes in, oldest first, with its versions oldest first (the current one last). */
interface PictureDocument {
  id: string;
  title: string;
  /** Its folder; `null` for a document at the top, straight in `files/`. */
  folderId: string | null;
  versions: PictureVersion[];
  /** How many versions it has, counting those left out by "Current version only". */
  versionCount: number;
}

/**
 * Why a document (or one of its versions) is in `left out.csv`: the person may only view it, or,
 * found while the ZIP is written, it was deleted for good since the frozen moment, or its stored
 * file is missing or fails its SHA-256.
 */
export type LeftOutReason = 'view_only' | 'deleted_while_running' | 'missing_or_damaged';

/** A document the person sees but which doesn't go in. */
interface LeftOutDocument {
  title: string;
  folderId: string | null;
  reason: LeftOutReason;
}

/** What one export holds, frozen at `asOf`. */
export interface ExportPicture {
  asOf: Date;
  /** What is exported, as the top folder names it: the folder's or organization's name, or `Selection`. */
  name: string;
  versions: (typeof exportVersionChoices)[number];
  folders: PictureFolder[];
  documents: PictureDocument[];
  leftOut: LeftOutDocument[];
}

/** What an export covers: one folder and all inside it, the whole organization, or chosen documents. */
export type ExportCover =
  | { scope: 'folder'; folderId: string }
  | { scope: 'organization' }
  | { scope: 'selection'; documentIds: readonly string[] };

/** What a picture is read for: what it covers in one organization, and which versions go in. */
export type PictureScope = ExportCover & {
  organizationId: string;
  versions: ExportPicture['versions'];
};

/** What the top folder of a selection export names it by. */
const selectionName = 'Selection';

/**
 * The folder an export starts with is gone or hidden from the person now: no later try can
 * change that, so the export fails at once, saying so.
 */
export class ExportFolderGoneError extends Error {
  constructor() {
    super('The exported folder no longer exists or is hidden from the person.');
    this.name = 'ExportFolderGoneError';
  }
}

type SeenFolder = Omit<PictureFolder, 'inZip'>;

/** The organization's folders the person sees, sisters in name order. */
async function seenFoldersOf(
  db: Queryable,
  sight: Sight,
  organizationId: string,
): Promise<SeenFolder[]> {
  return sight.visibleFolders(
    await db
      .select({ id: folders.id, parentId: folders.parentId, name: folders.name })
      .from(folders)
      .where(eq(folders.organizationId, organizationId))
      .orderBy(asc(folders.name), asc(folders.id)),
  );
}

/** The folders of `seen` with no parent: those at the top of the organization. */
const topsOf = (seen: readonly SeenFolder[]) => seen.filter((folder) => folder.parentId === null);

/**
 * `tops` (each to sit straight in `files/`) and every folder of `seen` inside each that `keep`
 * keeps, each parent before its children. A folder inside one hidden from the person is never
 * reached, so it is left out too.
 */
function walk(
  seen: readonly SeenFolder[],
  tops: readonly SeenFolder[],
  keep: (folder: SeenFolder) => boolean = () => true,
): SeenFolder[] {
  const children = Map.groupBy(seen, (folder) => folder.parentId);
  const picked: SeenFolder[] = [];
  const visit = (folder: SeenFolder) => {
    if (!keep(folder)) return;
    picked.push(folder);
    for (const child of children.get(folder.id) ?? []) visit(child);
  };
  for (const top of tops) visit({ ...top, parentId: null });
  return picked;
}

/** The ids of the folders `folderIds` (`null` for the top) and of every folder above each. */
function withAncestors(seen: readonly SeenFolder[], folderIds: Iterable<string | null>) {
  const parentOf = new Map(seen.map((folder) => [folder.id, folder.parentId]));
  const found = new Set<string>();
  for (const folderId of folderIds) {
    let id = folderId;
    while (id !== null && !found.has(id)) {
      found.add(id);
      id = parentOf.get(id) ?? null;
    }
  }
  return found;
}

const DocumentId = z.uuid();

/** The well-formed ids among `ids`: a malformed one is no document, treated as not there. */
export const wellFormedIds = (ids: readonly string[]): string[] =>
  ids.filter((id) => DocumentId.safeParse(id).success);

/** Where the documents `scope` covers are, given the folders it holds. */
function coveredDocuments(scope: PictureScope, heldIds: readonly string[]): SQL | undefined {
  if (scope.scope === 'folder') return inArray(documents.folderId, [...heldIds]);
  if (scope.scope === 'organization') return undefined;
  const ids = wellFormedIds(scope.documentIds);
  return ids.length === 0 ? sql`false` : inArray(documents.id, ids);
}

/** The name the top folder gives what `scope` covers. */
async function nameOf(
  db: Queryable,
  scope: PictureScope,
  exportedFolder: SeenFolder | undefined,
): Promise<string> {
  if (scope.scope === 'selection') return selectionName;
  if (scope.scope === 'folder') return exportedFolder?.name ?? '';
  const [organization] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, scope.organizationId));
  return organization?.name ?? '';
}

/** The folders a folder or whole-organization export holds, all in the ZIP. */
function heldFolders(seen: readonly SeenFolder[], scope: PictureScope): SeenFolder[] {
  if (scope.scope === 'organization') return walk(seen, topsOf(seen));
  if (scope.scope === 'selection') return [];
  const root = seen.find((folder) => folder.id === scope.folderId);
  if (!root) throw new ExportFolderGoneError();
  return walk(seen, [root]);
}

/**
 * Reads the picture of `scope` as `sight` sees it, through `db` (a repeatable-read transaction in
 * the worker, so every read sees the same moment). A document goes in when the person's level on
 * it reaches Download; one they may only view is left out, named in `left out.csv`. Documents in
 * the trash and those hidden from the person are never read, even when selected.
 *
 * A folder export holds the folder and every folder inside it the person sees (empty ones too); a
 * whole-organization export every folder they see; a selection only the folders above its
 * documents. Throws {@link ExportFolderGoneError} when the exported folder is gone or hidden.
 */
export async function readExportPicture(
  db: Queryable,
  sight: Sight,
  scope: PictureScope,
  asOf: Date,
): Promise<ExportPicture> {
  const seen = await seenFoldersOf(db, sight, scope.organizationId);
  const held = heldFolders(seen, scope);
  const heldIds = new Set(held.map(({ id }) => id));
  const found = (
    await db
      .select({
        id: documents.id,
        title: documents.title,
        ...documentAccessOf(sight),
      })
      .from(documents)
      .where(
        and(
          eq(documents.organizationId, scope.organizationId),
          coveredDocuments(scope, [...heldIds]),
          inUse(sight),
        ),
      )
      .orderBy(asc(documents.createdAt), asc(documents.id))
  ).filter(
    // The whole organization: only documents at the top or in a folder it holds.
    (document) =>
      scope.scope !== 'organization' ||
      document.folderId === null ||
      heldIds.has(document.folderId),
  );
  const goingIn = found.filter((document) => {
    const level = sight.levelOn(document);
    return level !== undefined && reaches(level, 'download');
  });
  const leftOut = found.filter((document) => !goingIn.includes(document));
  const versions = await versionsOf(
    db,
    goingIn.map(({ id }) => id),
  );
  const kept = (all: StoredVersion[]) => (scope.versions === 'current' ? all.slice(-1) : all);
  const texts = await textsOf(
    db,
    goingIn.flatMap(({ id }) => kept(versions.get(id) ?? []).map((version) => version.id)),
  );
  return {
    asOf,
    name: await nameOf(db, scope, held[0]),
    versions: scope.versions,
    folders:
      scope.scope === 'selection'
        ? selectionFolders(seen, goingIn, leftOut)
        : held.map((folder) => ({ ...folder, inZip: true })),
    documents: goingIn.map((document) => {
      const all = versions.get(document.id) ?? [];
      return {
        id: document.id,
        title: document.title,
        folderId: document.folderId,
        versions: kept(all).map((version) => ({
          ...version,
          ...(texts.get(version.id) ?? { texts: [], noText: 'not_read_yet' }),
        })),
        versionCount: all.length,
      };
    }),
    leftOut: leftOut.map((document) => ({
      title: document.title,
      folderId: document.folderId,
      reason: 'view_only',
    })),
  };
}

/**
 * The folders of a selection: every folder above a document going in, in the ZIP, and every
 * folder above one left out, named in `left out.csv` but only in the ZIP when also needed there.
 */
function selectionFolders(
  seen: readonly SeenFolder[],
  goingIn: readonly { folderId: string | null }[],
  leftOut: readonly { folderId: string | null }[],
): PictureFolder[] {
  const needed = withAncestors(
    seen,
    goingIn.map(({ folderId }) => folderId),
  );
  const named = withAncestors(
    seen,
    leftOut.map(({ folderId }) => folderId),
  );
  return walk(seen, topsOf(seen), ({ id }) => needed.has(id) || named.has(id)).map((folder) => ({
    ...folder,
    inZip: needed.has(folder.id),
  }));
}

/** Most ids in one `in (...)` list, well below Postgres's limit of 65,535 parameters. */
const idsPerRead = 1000;

/** The versions of `documentIds`, by document, oldest first. */
async function versionsOf(
  db: Queryable,
  documentIds: readonly string[],
): Promise<Map<string, StoredVersion[]>> {
  const byDocument = new Map<string, StoredVersion[]>();
  for (let at = 0; at < documentIds.length; at += idsPerRead) {
    const rows = await db
      .select({
        documentId: documentVersions.documentId,
        id: documentVersions.id,
        number: documentVersions.versionNumber,
        fileName: documentVersions.fileName,
        storageKey: documentVersions.storageKey,
        sizeBytes: documentVersions.sizeBytes,
        sha256: documentVersions.sha256,
      })
      .from(documentVersions)
      .where(inArray(documentVersions.documentId, documentIds.slice(at, at + idsPerRead)))
      .orderBy(asc(documentVersions.versionNumber));
    for (const { documentId, ...version } of rows) {
      const known = byDocument.get(documentId);
      if (known) known.push(version);
      else byDocument.set(documentId, [version]);
    }
  }
  return byDocument;
}
