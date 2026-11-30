import type { Transaction } from '../database/database.js';
import { documents, type FolderLevel } from '../database/schema/index.js';
import type { Sight } from '../sight/sight.js';
import { documentAccessOf, documentInUse } from './document-in-use.js';
import { documentNotFound, isDocumentId } from './document-not-found.js';

/**
 * Locks one of the organization's documents in use that `sight` sees, for a change needing the
 * level `needed` on it, against other changes to its tags and values until `tx` ends, and
 * answers its title. A malformed, unknown, another organization's, trashed or hidden document
 * answers `404 document_not_found`; then a level too low `403 level_too_low`.
 */
export async function lockDocumentInUse(
  tx: Transaction,
  sight: Sight,
  organizationId: string,
  documentId: string,
  needed: FolderLevel,
): Promise<{ title: string }> {
  if (!isDocumentId(documentId)) throw documentNotFound();
  const [document] = await tx
    .select({ title: documents.title, ...documentAccessOf(sight) })
    .from(documents)
    .where(documentInUse(sight, organizationId, documentId))
    .for('no key update');
  if (!document) throw documentNotFound();
  sight.requireOn(document, needed);
  return { title: document.title };
}
