import { HttpStatus, Injectable } from '@nestjs/common';
import { documentTagsMax } from '@paperstack/limits';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { requireAll } from '../api-pattern/require-all.js';
import { organizationSubject } from '../audit/organization-subject.js';
import { AuditRecorder, type NewAuditEntry } from '../audit/recorder.js';
import { Database, type Transaction } from '../database/database.js';
import { documents, documentTags, type FolderLevel, tags } from '../database/schema/index.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import type { Sight } from '../sight/sight.js';
import { SightService } from '../sight/sight.service.js';
import { isTagId, tagNotFound, tagsNotFound } from '../tags/tag-not-found.js';
import { documentAccessOf, inUse } from './document-in-use.js';
import { documentsNotFound, isDocumentId } from './document-not-found.js';
import type { BulkTagInput, Document } from './documents.schemas.js';
import { DocumentsService } from './documents.service.js';
import { lockDocumentInUse } from './lock-document.js';

/** One tag really put on or taken off one document. */
type TagChange = Pick<typeof documentTags.$inferSelect, 'documentId' | 'tagId'>;

/**
 * The entry recording `change` as `activity`, with the document's title and the tag's name as they
 * are now, sending its `document.tagged` / `document.untagged` with the tag's id.
 */
const tagEntry = (
  activity: 'document.tag_added' | 'document.tag_removed',
  { documentId, tagId }: TagChange,
  names: { title: string; tagName: string | undefined },
): NewAuditEntry => ({
  activity,
  subject: { kind: 'document', id: documentId, name: names.title },
  details: { tag: names.tagName },
  event: { tagId },
});

/** A document would carry more than 50 tags; a bulk change lists every such document. */
const tooManyTags = (documentIds?: string[]) =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'too_many_tags',
    `A document can have at most ${String(documentTagsMax)} tags.`,
    documentIds && { members: { documentIds } },
  );

/**
 * A document's tags, changed one at a time (see the ADR on a document's tags changing one at a
 * time). Adding and removing are idempotent and leave the document's updated time and updated-by
 * alone; each answers the whole document, so colleagues' changes show too.
 */
@Injectable()
export class DocumentTagsService {
  constructor(
    private readonly database: Database,
    private readonly documents: DocumentsService,
    private readonly audit: AuditRecorder,
    private readonly sight: SightService,
  ) {}

  /**
   * Puts one of the organization's tags on one of its documents in use, recording
   * `document.tag_added` with the tag's name and sending `document.tagged` with its id. A tag already
   * there is fine, and records nothing. A document holds at most 50 tags: its row stays locked
   * while counting, so adds at the same moment can't pass the cap.
   */
  async add(signedIn: SignedInContext, documentId: string, tagId: string): Promise<Document> {
    await this.database.db.transaction(async (tx) => {
      const locked = await this.lockBoth(tx, signedIn, documentId, tagId);
      const [carried] = await tx
        .select({
          count: sql<number>`count(*)::int`,
          already: sql<boolean>`bool_or(${documentTags.tagId} = ${tagId})`,
        })
        .from(documentTags)
        .where(eq(documentTags.documentId, documentId));
      if (carried?.already) return;
      if ((carried?.count ?? 0) >= documentTagsMax) throw tooManyTags();
      await tx.insert(documentTags).values({ documentId, tagId });
      await this.audit.record(
        tx,
        signedIn,
        tagEntry('document.tag_added', { documentId, tagId: locked.tagId }, locked),
      );
    });
    return this.documents.get(signedIn, documentId);
  }

  /**
   * Takes one of the organization's tags off one of its documents in use, recording
   * `document.tag_removed` with the tag's name and sending `document.untagged` with its id; a tag not
   * there is fine, and records nothing.
   */
  async remove(signedIn: SignedInContext, documentId: string, tagId: string): Promise<Document> {
    await this.database.db.transaction(async (tx) => {
      const locked = await this.lockBoth(tx, signedIn, documentId, tagId);
      const removed = await tx
        .delete(documentTags)
        .where(and(eq(documentTags.documentId, documentId), eq(documentTags.tagId, tagId)))
        .returning({ tagId: documentTags.tagId });
      if (removed.length === 0) return;
      await this.audit.record(
        tx,
        signedIn,
        tagEntry('document.tag_removed', { documentId, tagId: locked.tagId }, locked),
      );
    });
    return this.documents.get(signedIn, documentId);
  }

  /**
   * Adds and takes off tags on many of the organization's documents in use at once, all or nothing,
   * with the same meaning as one at a time: a tag already there or already off is fine. Answers
   * every document in full, in the order sent. Every malformed, unknown, another organization's,
   * trashed or hidden document answers one `404 document_not_found` listing them; then one
   * document whose folder doesn't give the person Edit refuses it all with `403 level_too_low`;
   * every such tag answers one `404 tag_not_found`; every document an add would push past 50 tags
   * one `409 too_many_tags`.
   *
   * Records `document.tag_added` / `document.tag_removed` for each tag really put on or taken off
   * each document, each sending its own `document.tagged` / `document.untagged`; when the request
   * covers more than one document, they are started by one `document.tags_changed_in_bulk` naming
   * the tags really added and taken off, which sends no event.
   */
  async changeMany(signedIn: SignedInContext, input: BulkTagInput): Promise<Document[]> {
    const { organizationId } = signedIn.membership;
    // The input's ids are each once already, in lower case.
    const { documentIds, add = [], remove = [] } = input;
    return this.database.db.transaction(async (tx) => {
      const sight = await this.sight.of(signedIn, tx);
      const titles = await this.lockDocuments(tx, sight, organizationId, documentIds, 'edit');
      const tagNames = await this.lockTags(tx, organizationId, [...add, ...remove]);
      let removed: TagChange[] = [];
      if (remove.length > 0) {
        removed = await tx
          .delete(documentTags)
          .where(
            and(inArray(documentTags.documentId, documentIds), inArray(documentTags.tagId, remove)),
          )
          .returning();
      }
      let added: TagChange[] = [];
      if (add.length > 0) {
        await this.checkRoom(tx, documentIds, add);
        added = await tx
          .insert(documentTags)
          .values(documentIds.flatMap((documentId) => add.map((tagId) => ({ documentId, tagId }))))
          .onConflictDoNothing()
          .returning();
      }
      const entries = (
        activity: 'document.tag_added' | 'document.tag_removed',
        changes: TagChange[],
      ): NewAuditEntry[] =>
        changes.map((change) =>
          tagEntry(activity, change, {
            title: titles.get(change.documentId) ?? '',
            tagName: tagNames.get(change.tagId),
          }),
        );
      const started = [
        ...entries('document.tag_removed', removed),
        ...entries('document.tag_added', added),
      ];
      if (started.length === 0)
        return this.documents.getMany(sight, organizationId, documentIds, tx);
      // The tags really put on or taken off somewhere, in the order sent.
      const namesOf = (sent: string[], changes: TagChange[]) =>
        sent
          .filter((id) => changes.some((change) => change.tagId === id))
          .map((id) => tagNames.get(id));
      await this.audit.record(
        tx,
        signedIn,
        documentIds.length > 1
          ? {
              activity: 'document.tags_changed_in_bulk',
              subject: await organizationSubject(tx, organizationId),
              details: { added: namesOf(add, added), removed: namesOf(remove, removed) },
              started,
            }
          : started,
      );
      return this.documents.getMany(sight, organizationId, documentIds, tx);
    });
  }

  /**
   * Locks the organization's documents in use that `sight` sees among `ids` against other tag
   * changes until `tx` ends, always in id order so two changes over the same documents can't
   * deadlock, and answers their titles by id. Any other id answers `404 document_not_found` listing
   * every one; then any whose folder doesn't give the person the level `needed` one
   * `403 level_too_low`.
   */
  private async lockDocuments(
    tx: Transaction,
    sight: Sight,
    organizationId: string,
    ids: string[],
    needed: FolderLevel,
  ): Promise<Map<string, string>> {
    const locked = await requireAll(
      ids,
      isDocumentId,
      (wellFormed) =>
        tx
          .select({ id: documents.id, title: documents.title, ...documentAccessOf(sight) })
          .from(documents)
          .where(
            and(
              inArray(documents.id, wellFormed),
              eq(documents.organizationId, organizationId),
              inUse(sight),
            ),
          )
          .orderBy(documents.id)
          .for('no key update'),
      documentsNotFound,
    );
    for (const row of locked) sight.requireOn(row, needed);
    return new Map(locked.map((row) => [row.id, row.title]));
  }

  /**
   * Locks the organization's tags among `ids` against being deleted until `tx` ends, and answers
   * their names by id. Any other id answers `404 tag_not_found` listing every one.
   */
  private async lockTags(
    tx: Transaction,
    organizationId: string,
    ids: string[],
  ): Promise<Map<string, string>> {
    const locked = await requireAll(
      ids,
      isTagId,
      (wellFormed) =>
        tx
          .select({ id: tags.id, name: tags.name })
          .from(tags)
          .where(and(inArray(tags.id, wellFormed), eq(tags.organizationId, organizationId)))
          .for('key share'),
      tagsNotFound,
    );
    return new Map(locked.map((row) => [row.id, row.name]));
  }

  /**
   * Answers `409 too_many_tags` listing the (locked) documents that adding `add` would give more
   * than 50 tags.
   */
  private async checkRoom(tx: Transaction, documentIds: string[], add: string[]): Promise<void> {
    const full = await tx
      .select({ documentId: documentTags.documentId })
      .from(documentTags)
      .where(
        and(inArray(documentTags.documentId, documentIds), notInArray(documentTags.tagId, add)),
      )
      .groupBy(documentTags.documentId)
      .having(sql`count(*) + ${add.length} > ${documentTagsMax}`);
    if (full.length === 0) return;
    const over = new Set(full.map(({ documentId }) => documentId));
    throw tooManyTags(documentIds.filter((id) => over.has(id)));
  }

  /**
   * Locks the document (against other tag changes on it) and the tag (against being deleted) until
   * `tx` ends, and answers the document's title and the tag's id and name. A malformed, unknown, another
   * organization's, trashed or hidden document answers `404 document_not_found`; a malformed,
   * unknown or another organization's tag `404 tag_not_found`.
   */
  private async lockBoth(
    tx: Transaction,
    signedIn: SignedInContext,
    documentId: string,
    tagId: string,
  ): Promise<{ title: string; tagId: string; tagName: string }> {
    const { organizationId } = signedIn.membership;
    const sight = await this.sight.of(signedIn, tx);
    const { title } = await lockDocumentInUse(tx, sight, organizationId, documentId, 'edit');
    if (!isTagId(tagId)) throw tagNotFound();
    const [tag] = await tx
      .select({ id: tags.id, name: tags.name })
      .from(tags)
      .where(and(eq(tags.id, tagId), eq(tags.organizationId, organizationId)))
      .for('key share');
    if (!tag) throw tagNotFound();
    return { title, tagId: tag.id, tagName: tag.name };
  }
}
