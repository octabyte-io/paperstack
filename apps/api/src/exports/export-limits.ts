import { HttpStatus } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import type { Transaction } from '../database/database.js';
import { documentExports } from '../database/schema/index.js';
import { seenFolder } from '../folders/seen-folder.js';
import type { Sight } from '../sight/sight.js';
import { type ExportCover, type ExportPicture, wellFormedIds } from './export-picture.js';
import type { ExportPreview, exportStartRefusals, PreviewExportInput } from './exports.schemas.js';

// What an export would hold before it is started, and the limits on starting one (ADR 0142): one
// waiting or running export per person, at most 5 ready ones kept, and never an export of nothing
// but View-only documents.

/** The most ready exports one person may keep. */
const mostReady = 5;

type StartRefusal = (typeof exportStartRefusals)[number];

/** Why a start is refused, in the Export dialog's own warning words. */
const refusalWords: Record<StartRefusal, string> = {
  export_in_progress:
    'You already have an export being built. Wait for it to finish, or cancel it.',
  too_many_ready_exports: `You already keep ${String(mostReady)} ready exports. Delete one, or wait for one to expire.`,
  nothing_to_export:
    'Nothing to export: you may only view these documents, and export needs Download.',
};

/**
 * What `input` covers in organization `organizationId` as `sight` sees it: a folder the person
 * doesn't see (or a malformed or unknown one) answers `404 folder_not_found`.
 */
export async function coverOf(
  tx: Transaction,
  organizationId: string,
  sight: Sight,
  input: PreviewExportInput,
): Promise<ExportCover> {
  if (input.scope === 'folder') {
    const folder = await seenFolder(tx, organizationId, sight, input.folderId, 'view');
    return { scope: 'folder', folderId: folder.id };
  }
  if (input.scope === 'selection') {
    return { scope: 'selection', documentIds: wellFormedIds(input.documentIds) };
  }
  return { scope: 'organization' };
}

/**
 * Waits for, then holds until the transaction ends, membership `membershipId`'s export lock: every
 * start holds it, so two starts at once (two browser tabs) can't both pass the limits.
 */
export async function lockStarts(tx: Transaction, membershipId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`paperstack:exports:${membershipId}`}, 0))`,
  );
}

/**
 * Why membership `membershipId` may not start an export of `picture` now, if it may not: one of
 * theirs is waiting or running, they keep the most ready ones, or every document is View-only.
 */
async function refusalOf(
  tx: Transaction,
  membershipId: string,
  picture: ExportPicture,
): Promise<StartRefusal | undefined> {
  const [kept] = await tx
    .select({
      live: sql<number>`(count(*) filter (where ${documentExports.state} in ('waiting', 'running')))::int`,
      ready: sql<number>`(count(*) filter (where ${documentExports.state} = 'ready'))::int`,
    })
    .from(documentExports)
    .where(eq(documentExports.membershipId, membershipId));
  if ((kept?.live ?? 0) > 0) return 'export_in_progress';
  if ((kept?.ready ?? 0) >= mostReady) return 'too_many_ready_exports';
  if (picture.documents.length === 0 && picture.leftOut.length > 0) return 'nothing_to_export';
  return undefined;
}

/** Refuses with `409` when membership `membershipId` may not start an export of `picture` now. */
export async function checkMayStart(
  tx: Transaction,
  membershipId: string,
  picture: ExportPicture,
): Promise<void> {
  const refusal = await refusalOf(tx, membershipId, picture);
  if (refusal) throw new ProblemException(HttpStatus.CONFLICT, refusal, refusalWords[refusal]);
}

/** The rough size of `picture`'s files: every version, or only each document's current one. */
function roughSizeOf(picture: ExportPicture): ExportPreview['roughSizeBytes'] {
  let all = 0;
  let current = 0;
  for (const { versions } of picture.documents) {
    for (const version of versions) all += version.sizeBytes;
    current += versions.at(-1)?.sizeBytes ?? 0;
  }
  return { all, current };
}

/**
 * The preview of `picture` (read with every version) for membership `membershipId`: its counts,
 * rough sizes, and the refusal a start would answer now, if any.
 */
export async function previewOf(
  tx: Transaction,
  membershipId: string,
  picture: ExportPicture,
): Promise<Omit<ExportPreview, 'emailsWhenDone'>> {
  const refusal = await refusalOf(tx, membershipId, picture);
  return {
    documentCount: picture.documents.length,
    leftOutCount: picture.leftOut.length,
    roughSizeBytes: roughSizeOf(picture),
    refusal: refusal ? { code: refusal, detail: refusalWords[refusal] } : null,
  };
}
