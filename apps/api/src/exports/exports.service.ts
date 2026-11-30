import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { ByteRange, StorageProvider } from '@paperstack/storage';
import { and, eq, getTableColumns, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { createdOrder, type ListQuery, positionOf, toPage } from '../api-pattern/list-page.js';
import { ProblemException } from '../api-pattern/problem.js';
import { organizationSubject } from '../audit/organization-subject.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database, type Transaction } from '../database/database.js';
import { documentExports } from '../database/schema/index.js';
import {
  openStoredFile,
  recordedDownload,
  type DocumentDownload,
} from '../documents/stored-download.js';
import { emailIsSetUp, MAIL_SETTINGS, type MailSettings } from '../mail/mail-sender.js';
import { checkRoleHolds, notAllowed } from '../roles/actions.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { SightService } from '../sight/sight.service.js';
import { exportStorageKey } from '../storage/storage-keys.js';
import { STORAGE } from '../storage/storage.module.js';
import { type RangeAsk, rangeOf } from './byte-ranges.js';
import { ExportJobs } from './export-jobs.js';
import { checkMayStart, coverOf, lockStarts, previewOf } from './export-limits.js';
import { readExportPicture } from './export-picture.js';
import { mayHoldExport } from './export-rights.js';
import type {
  Export,
  ExportPage,
  ExportPreview,
  PreviewExportInput,
  StartExportInput,
} from './exports.schemas.js';

type ExportRow = typeof documentExports.$inferSelect;

const ExportId = z.uuid();

/** One answer for an export id that is malformed, unknown or someone else's, so ids can't be probed. */
const exportNotFound = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'export_not_found',
    'This export does not exist or you did not start it.',
  );

const exportNotReady = () =>
  new ProblemException(HttpStatus.CONFLICT, 'export_not_ready', 'This export is not ready.');

const exportExpired = () =>
  new ProblemException(
    HttpStatus.GONE,
    'export_expired',
    'This export was kept its 7 days and has been deleted. Start a new export to get the files again.',
  );

/** A range past the end of the ZIP, answered with its whole size as `Content-Range` asks. */
const rangeNotSatisfiable = (size: number) =>
  new ProblemException(
    HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
    'export_range_not_satisfiable',
    "The asked range starts past the end of this export's ZIP.",
    { headers: { 'content-range': `bytes */${String(size)}` } },
  );

/** An export's ZIP being downloaded: only `range` of it if given, with what names the file. */
export interface ExportDownload extends DocumentDownload {
  range: ByteRange | undefined;
  etag: string;
  lastModified: string;
}

const exportNotLive = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'export_not_live',
    'This export is no longer waiting or being built.',
  );

const iso = (when: Date | null) => when?.toISOString() ?? null;

/** An export row as its starter sees it. */
const toExport = (row: ExportRow): Export => ({
  id: row.id,
  state: row.state,
  origin: row.origin,
  scope: row.scope,
  scopeName: row.scopeName,
  folderId: row.folderId,
  versions: row.versions,
  documentCount: row.documentCount,
  leftOutCount: row.leftOutCount,
  documentsDone: row.documentsDone,
  bytesWritten: row.bytesWritten,
  fileName: row.fileName,
  sizeBytes: row.sizeBytes,
  problem: row.problem,
  asOf: iso(row.asOf),
  createdAt: row.createdAt.toISOString(),
  readyAt: iso(row.readyAt),
  keepUntil: iso(row.keepUntil),
  finishedAt: iso(row.finishedAt),
});

/**
 * Exports (ADR 0142) as their starter starts, follows and downloads them. Every export belongs to
 * the membership that started it: anyone else, the Owner and Admins included, is answered as for
 * an export that never existed.
 */
@Injectable()
export class ExportsService {
  private readonly logger = new Logger('Exports');

  constructor(
    private readonly database: Database,
    private readonly sight: SightService,
    private readonly audit: AuditRecorder,
    private readonly clock: Clock,
    private readonly jobs: ExportJobs,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    @Inject(MAIL_SETTINGS) private readonly mail: MailSettings,
  ) {}

  /**
   * Starts an export of a folder the caller sees, of a selection or of the whole organization:
   * saves it `waiting` with how many documents go in and how many are left out (View-only for the
   * caller), as their sight finds them now, records `export.started` in the same transaction, then
   * queues it for the worker. A folder that is malformed, unknown or hidden answers `404
   * folder_not_found`; the whole organization for a role without `organization.export` (anyone but
   * the Owner and Admins) `403 not_allowed`. A selection's ids that are malformed, unknown, hidden
   * or in the trash are treated as not there. Refused with `409` while the caller has an export
   * waiting or running (`export_in_progress`) or keeps 5 ready ones (`too_many_ready_exports`), and
   * when every document is View-only (`nothing_to_export`). Started through the local-only door,
   * its origin is the command line.
   */
  async start(signedIn: SignedInContext, input: StartExportInput): Promise<Export> {
    const { organizationId, id: membershipId, role } = signedIn.membership;
    if (input.scope === 'organization') checkRoleHolds(role, 'organization.export');
    const row = await this.database.db.transaction(async (tx) => {
      await lockStarts(tx, membershipId);
      // Read again under the lock: rights taken meanwhile cancel only what was started before.
      if (!(await mayHoldExport(tx, membershipId, input.scope))) throw notAllowed();
      const { cover, picture } = await this.pictureNow(tx, signedIn, input, input.versions);
      await checkMayStart(tx, membershipId, picture);
      const [saved] = await tx
        .insert(documentExports)
        .values({
          organizationId,
          membershipId,
          startedBy: signedIn.user.id,
          // `paperstack export` starts through the local-only door (ADR 0150).
          origin: signedIn.fromCommandLine ? 'command_line' : 'web',
          scope: cover.scope,
          folderId: cover.scope === 'folder' ? cover.folderId : null,
          documentIds: cover.scope === 'selection' ? [...cover.documentIds] : null,
          scopeName: picture.name,
          versions: input.versions,
          documentCount: picture.documents.length,
          leftOutCount: picture.leftOut.length,
          createdAt: this.clock.now(),
        })
        .returning();
      if (!saved) throw new Error('The export was not saved');
      await this.audit.record(tx, signedIn, {
        activity: 'export.started',
        subject: await organizationSubject(tx, organizationId),
        // Never names the folder nor the documents: an entry about the organization reaches plugins
        // reading the log even when they are hidden from them.
        details: {
          export: saved.id,
          scope: cover.scope,
          versions: input.versions,
          documents: saved.documentCount,
          leftOut: saved.leftOutCount,
        },
      });
      return saved;
    });
    await this.jobs.add(row.id);
    return toExport(row);
  }

  /**
   * What an export of `input` would hold if the caller started it now: the counts and rough sizes
   * of what goes in, as their sight finds it, why a start would be refused, and whether an email
   * would follow (email set up on the server). Refuses as a start
   * does for the whole organization or a folder they don't see.
   */
  async preview(signedIn: SignedInContext, input: PreviewExportInput): Promise<ExportPreview> {
    const { id: membershipId, role } = signedIn.membership;
    if (input.scope === 'organization') checkRoleHolds(role, 'organization.export');
    const preview = await this.database.db.transaction(async (tx) => {
      const { picture } = await this.pictureNow(tx, signedIn, input, 'all');
      return previewOf(tx, membershipId, picture);
    });
    return { ...preview, emailsWhenDone: emailIsSetUp(this.mail) };
  }

  /**
   * What `input` covers, and its picture as the caller's sight finds it now through `tx`, with
   * `versions`: `404 folder_not_found` for a folder they don't see.
   */
  private async pictureNow(
    tx: Transaction,
    signedIn: SignedInContext,
    input: PreviewExportInput,
    versions: StartExportInput['versions'],
  ) {
    const { organizationId } = signedIn.membership;
    const sight = await this.sight.of(signedIn, tx);
    const cover = await coverOf(tx, organizationId, sight, input);
    const picture = await readExportPicture(
      tx,
      sight,
      { ...cover, organizationId, versions },
      this.clock.now(),
    );
    return { cover, picture };
  }

  /**
   * Cancels one of the caller's own waiting or running exports at once, recording
   * `export.cancelled`, and deletes whatever of its ZIP is stored; a running one stops after the
   * document it is writing. Anything else of theirs answers `409 export_not_live`; anything but
   * their own `404 export_not_found`.
   */
  async cancel(signedIn: SignedInContext, id: string): Promise<Export> {
    const own = await this.ownExport(signedIn, id);
    const row = await this.database.db.transaction(async (tx) => {
      const [cancelled] = await tx
        .update(documentExports)
        .set({ state: 'cancelled', finishedAt: this.clock.now() })
        .where(
          and(
            eq(documentExports.id, own.id),
            inArray(documentExports.state, ['waiting', 'running']),
          ),
        )
        .returning();
      if (!cancelled) throw exportNotLive();
      await this.audit.record(tx, signedIn, {
        activity: 'export.cancelled',
        subject: await organizationSubject(tx, cancelled.organizationId),
        details: { export: cancelled.id },
      });
      return cancelled;
    });
    const key = exportStorageKey(row.organizationId, row.id);
    await this.storage.delete(key).catch((error: unknown) => {
      this.logger.error(`Could not delete the ZIP of cancelled export ${row.id}: ${String(error)}`);
    });
    return toExport(row);
  }

  /**
   * Deletes one of the caller's own ready exports before its 7 days are up: its ZIP first, then
   * the export itself, recording `export.deleted`. Not ready answers `409 export_not_ready`;
   * anything but their own `404 export_not_found`.
   */
  async delete(signedIn: SignedInContext, id: string): Promise<void> {
    const row = await this.ownExport(signedIn, id);
    if (row.state !== 'ready') throw exportNotReady();
    // The ZIP goes first: a failure leaves the export as it was, never a ZIP that nothing names.
    await this.storage.delete(exportStorageKey(row.organizationId, row.id));
    await this.database.db.transaction(async (tx) => {
      const [deleted] = await tx
        .delete(documentExports)
        .where(and(eq(documentExports.id, row.id), eq(documentExports.state, 'ready')))
        .returning({ id: documentExports.id });
      if (!deleted) throw exportNotFound();
      await this.audit.record(tx, signedIn, {
        activity: 'export.deleted',
        subject: await organizationSubject(tx, row.organizationId),
        details: { export: row.id },
      });
    });
  }

  /** One page of the caller's own exports, newest started first (then by id). */
  async list(signedIn: SignedInContext, { cursor, limit }: ListQuery): Promise<ExportPage> {
    const page = createdOrder(documentExports, 'desc', cursor);
    const rows = await this.database.db
      .select({
        ...getTableColumns(documentExports),
        position: positionOf(documentExports.createdAt),
      })
      .from(documentExports)
      .where(and(eq(documentExports.membershipId, signedIn.membership.id), page.after))
      .orderBy(...page.order)
      .limit(limit + 1);
    return toPage(rows, limit, toExport);
  }

  /** One of the caller's own exports; anything else answers `404 export_not_found`. */
  async get(signedIn: SignedInContext, id: string): Promise<Export> {
    return toExport(await this.ownExport(signedIn, id));
  }

  /**
   * Opens one of the caller's own ready exports for download, saved under its ZIP name, recording
   * `export.downloaded` before the file is opened, so no byte is sent without its entry. One byte
   * range may be asked (`ask`), to resume a broken download: a range past the end answers
   * `416 export_range_not_satisfiable`. Expired answers `410 export_expired`, not ready otherwise
   * `409 export_not_ready`; anything but their own `404 export_not_found`, and so is a
   * whole-organization export once its starter is no longer the Owner or an Admin.
   */
  async download(signedIn: SignedInContext, id: string, ask: RangeAsk): Promise<ExportDownload> {
    const row = await this.ownExport(signedIn, id);
    // The last moment to check the starter's rights (ADR 0142): losing them takes the export, but
    // this holds even for a change made around that.
    if (!(await mayHoldExport(this.database.db, row.membershipId, row.scope))) {
      throw exportNotFound();
    }
    if (row.state === 'expired') throw exportExpired();
    const { storageKey, fileName, sizeBytes, readyAt } = row;
    if (
      row.state !== 'ready' ||
      storageKey === null ||
      fileName === null ||
      sizeBytes === null ||
      readyAt === null
    ) {
      throw exportNotReady();
    }
    // The ZIP never changes once ready, so its id and ready time name it for `If-Range`.
    const validators = { etag: `"${row.id}"`, lastModified: readyAt.toUTCString() };
    const answer = rangeOf(ask, sizeBytes, [validators.etag, validators.lastModified]);
    if (answer.kind === 'unsatisfiable') throw rangeNotSatisfiable(sizeBytes);
    const range = answer.kind === 'part' ? answer.range : undefined;
    const file = await recordedDownload(
      this.database,
      this.audit,
      signedIn,
      {
        activity: 'export.downloaded',
        subject: await organizationSubject(this.database.db, row.organizationId),
        details: { export: row.id },
      },
      async () => ({
        fileName,
        mimeType: 'application/zip',
        ...(await openStoredFile(this.storage, this.logger, storageKey, `export ${row.id}`, range)),
      }),
    );
    return { ...file, range, ...validators };
  }

  /** The caller's own export `id`, by a well-formed id, or `404 export_not_found`. */
  private async ownExport(signedIn: SignedInContext, id: string): Promise<ExportRow> {
    if (!ExportId.safeParse(id).success) throw exportNotFound();
    const [row] = await this.database.db
      .select()
      .from(documentExports)
      .where(
        and(eq(documentExports.id, id), eq(documentExports.membershipId, signedIn.membership.id)),
      );
    if (!row) throw exportNotFound();
    return row;
  }
}
