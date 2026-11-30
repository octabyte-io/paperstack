// A test settling how PaperStack's reading of a version's file text ended, as the real api's
// worker does (ADR 0121): the test environment reads no text out of files, so a test says what was
// read, or that reading failed for good. As in PaperStack, the first ending of a version's reading
// sends `version.text_read` by System, about its document, and a JPG or PNG is never read at all.
import {
  type StoredVersion,
  system,
  type WhichVersion,
  versionForTest,
  type World,
} from './world.js';

/** The stored types whose file text PaperStack never reads: pictures, whose words only OCR finds. */
const unreadTypes = new Set(['image/jpeg', 'image/png']);

/**
 * Sets how reading the file text of the version `named` of document `documentId` (its current one
 * if none) ended: `fileText`.
 * PaperStack reads a version once, so only the first ending sends `version.text_read`; a later one
 * only changes what the text reads answer.
 */
export function endTextReading(
  world: World,
  documentId: string,
  fileText: NonNullable<StoredVersion['fileText']>,
  named?: WhichVersion,
): void {
  const { document, version: current } = versionForTest(world, documentId, named);
  if (unreadTypes.has(current.mimeType)) {
    throw new Error(
      `PaperStack never reads the words of a ${current.mimeType} file, so ${document.fileName} gets none: a plugin that finds its words (such as OCR) hands them in, as ps.setPluginText does.`,
    );
  }
  const first = current.fileText === undefined;
  current.fileText = fileText;
  if (!first) return;
  world.send(system, {
    name: 'version.text_read',
    subject: { kind: 'document', id: document.id },
    data: { versionId: current.id, state: fileText.state },
  });
}
