import { Injectable } from '@nestjs/common';
import { and, asc, eq, max, type SQL, sql } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { documents, documentVersions, documentVersionTexts } from '../database/schema/index.js';
import { isFileTextOf, isPluginTextOf } from '../file-texts/file-text-row.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { SightService } from '../sight/sight.service.js';
import { documentAccessOf, documentInUse } from './document-in-use.js';
import { documentNotFound, isDocumentId } from './document-not-found.js';
import type { FileText, FileTextState } from './file-text.schemas.js';
import { isVersionNumber, versionNotFound } from './version-not-found.js';

/** A version's saved file text row as read, or all `null` when it has none yet. */
interface SavedText {
  body: string | null;
  failed: boolean | null;
  cut: boolean | null;
}

/** The words read from the versions' files of the documents a person sees (ADR 0027). */
@Injectable()
export class FileTextService {
  constructor(
    private readonly database: Database,
    private readonly sight: SightService,
  ) {}

  /**
   * The file text of the current version of one of the organization's documents in use. A
   * malformed id, an unknown one, another organization's, a trashed and a hidden (or limited to
   * others) document all answer `404 document_not_found`.
   */
  async ofCurrent(signedIn: SignedInContext, id: string): Promise<FileText> {
    if (!isDocumentId(id)) throw documentNotFound();
    const newest = this.database.db
      .select({ number: max(documentVersions.versionNumber) })
      .from(documentVersions)
      .where(eq(documentVersions.documentId, id));
    return this.of(signedIn, id, eq(documentVersions.versionNumber, sql`(${newest})`));
  }

  /**
   * The file text of version `number` of one of the organization's documents in use: the document
   * answers `404 document_not_found` as in {@link ofCurrent}, then a malformed number or one the
   * document never had `404 version_not_found`.
   */
  async ofVersion(signedIn: SignedInContext, id: string, number: string): Promise<FileText> {
    if (!isDocumentId(id)) throw documentNotFound();
    const wanted = isVersionNumber(number)
      ? eq(documentVersions.versionNumber, Number(number))
      : sql`false`;
    return this.of(signedIn, id, wanted);
  }

  /** The file text of the version of document `id` that `wanted` picks. */
  private async of(signedIn: SignedInContext, id: string, wanted: SQL): Promise<FileText> {
    const sight = await this.sight.of(signedIn);
    const [found] = await this.database.db
      .select({
        ...documentAccessOf(sight),
        versionId: documentVersions.id,
        versionNumber: documentVersions.versionNumber,
        saved: {
          body: documentVersionTexts.body,
          failed: sql<boolean | null>`${documentVersionTexts.failedAt} is not null`,
          cut: documentVersionTexts.cut,
        },
      })
      .from(documents)
      .leftJoin(documentVersions, and(eq(documentVersions.documentId, documents.id), wanted))
      .leftJoin(documentVersionTexts, isFileTextOf(documentVersions.id))
      .where(documentInUse(sight, signedIn.membership.organizationId, id));
    if (!found) throw documentNotFound();
    sight.requireOn(found, 'view');
    if (found.versionId === null || found.versionNumber === null) throw versionNotFound();
    return {
      versionNumber: found.versionNumber,
      ...fileTextOf(found.saved),
      pluginTexts: await this.pluginTextsOf(found.versionId),
    };
  }

  /** The plugin texts of version `versionId` (ADR 0114), one per plugin, by plugin name. */
  private async pluginTextsOf(versionId: string): Promise<FileText['pluginTexts']> {
    const rows = await this.database.db
      .select({
        plugin: documentVersionTexts.pluginName,
        text: documentVersionTexts.body,
        cut: documentVersionTexts.cut,
        savedAt: documentVersionTexts.createdAt,
      })
      .from(documentVersionTexts)
      .where(isPluginTextOf(versionId))
      .orderBy(asc(documentVersionTexts.pluginName));
    return rows.map((row) => ({ ...row, savedAt: row.savedAt.toISOString() }));
  }
}

/** What a version's saved file text row (or its lack) answers. */
function fileTextOf(saved: SavedText | null): Omit<FileText, 'versionNumber' | 'pluginTexts'> {
  const state: FileTextState =
    saved?.body == null ? 'not_read_yet' : saved.failed === true ? 'failed' : 'read';
  return {
    state,
    text: state === 'read' ? (saved?.body ?? '') : '',
    cut: state === 'read' && saved?.cut === true,
  };
}
