import { z } from 'zod';
import {
  change,
  changesOf,
  eventShape,
  exampleFieldId,
  exampleFolderId,
  exampleTagId,
  exampleVersionId,
  FolderId,
  Id,
} from './event-shape-parts.js';

// The shapes of document and version events, oldest version first per name.

/**
 * A field value as an event holds it: an option id, user ids, a number as its exact decimal text,
 * a date, yes or no, text; `null` when empty.
 */
const ShortValue = z.union([z.string(), z.boolean(), z.array(z.string()), z.null()]);

export const documentEventShapes = {
  'document.created': [
    eventShape({
      subject: 'document',
      meaning: 'A document was added, with its first version, in a folder or at the top.',
      data: z.strictObject({ versionId: Id, folderId: FolderId }),
      example: { versionId: exampleVersionId, folderId: exampleFolderId },
    }),
  ],
  'document.updated': [
    eventShape({
      subject: 'document',
      meaning: "A document's title, file name or description changed.",
      data: z.strictObject({
        changes: changesOf({ title: z.string(), fileName: z.string(), description: z.string() }),
      }),
      example: { changes: { title: { from: 'Invoice March', to: 'Invoice April' } } },
    }),
  ],
  'document.moved': [
    eventShape({
      subject: 'document',
      meaning: 'A document was moved to another folder or to the top.',
      data: z.strictObject({ changes: z.strictObject({ folderId: change(FolderId) }) }),
      example: { changes: { folderId: { from: null, to: exampleFolderId } } },
    }),
  ],
  'document.tagged': [
    eventShape({
      subject: 'document',
      meaning: 'A tag was put on a document.',
      data: z.strictObject({ tagId: Id }),
      example: { tagId: exampleTagId },
    }),
  ],
  'document.untagged': [
    eventShape({
      subject: 'document',
      meaning: 'A tag was taken off a document.',
      data: z.strictObject({ tagId: Id }),
      example: { tagId: exampleTagId },
    }),
  ],
  'document.value_changed': [
    eventShape({
      subject: 'document',
      meaning: "A document's value in one field was set, changed or cleared.",
      data: z.strictObject({
        fieldId: Id,
        changes: z.strictObject({ value: change(ShortValue) }),
      }),
      example: { fieldId: exampleFieldId, changes: { value: { from: null, to: '12.50' } } },
    }),
  ],
  'document.trashed': [
    eventShape({
      subject: 'document',
      meaning: 'A document was moved to the Trash.',
      data: z.strictObject({}),
      example: {},
    }),
  ],
  'document.restored': [
    eventShape({
      subject: 'document',
      meaning: 'A document was taken out of the Trash, back into a folder or the top.',
      data: z.strictObject({ folderId: FolderId }),
      example: { folderId: exampleFolderId },
    }),
  ],
  'document.deleted': [
    eventShape({
      subject: 'document',
      meaning: 'A document was deleted for good, with all its versions.',
      data: z.strictObject({}),
      example: {},
    }),
  ],
  'version.created': [
    eventShape({
      subject: 'document',
      meaning:
        "A new version became a document's current one, uploaded or restored from an older one.",
      data: z.strictObject({ versionId: Id, restoredFromVersionId: Id.nullable() }),
      example: { versionId: exampleVersionId, restoredFromVersionId: null },
    }),
  ],
  'version.text_saved': [
    eventShape({
      subject: 'document',
      meaning:
        "A plugin handed in new text for one of a document's versions (plugin text); `plugin` is its fixed name.",
      data: z.strictObject({ versionId: Id, plugin: z.string() }),
      example: { versionId: exampleVersionId, plugin: 'ocr' },
    }),
  ],
  'version.text_read': [
    eventShape({
      subject: 'document',
      meaning:
        "PaperStack saved the file text of one of a document's versions (`read`, perhaps with no words) or gave up on reading it for good (`failed`).",
      data: z.strictObject({ versionId: Id, state: z.enum(['read', 'failed']) }),
      example: { versionId: exampleVersionId, state: 'read' },
    }),
  ],
} as const;
