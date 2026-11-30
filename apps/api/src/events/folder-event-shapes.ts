import { z } from 'zod';
import { change, changesOf, eventShape, exampleFolderId, FolderId } from './event-shape-parts.js';

// The shapes of folder events, oldest version first per name: enough for a script to mirror the
// folder tree. What sits inside a moved folder sends nothing, since its own folder is the same; every
// folder inside a deleted one sends its own folder.deleted (see the ADR on knock-on changes sending
// one event per thing).

export const folderEventShapes = {
  'folder.created': [
    eventShape({
      subject: 'folder',
      meaning: 'A folder was made inside another folder, or at the top when parentId is empty.',
      data: z.strictObject({ parentId: FolderId }),
      example: { parentId: exampleFolderId },
    }),
  ],
  'folder.updated': [
    eventShape({
      subject: 'folder',
      meaning: 'A folder was renamed.',
      data: z.strictObject({ changes: changesOf({ name: z.string() }) }),
      example: { changes: { name: { from: 'Invoices', to: 'Bills' } } },
    }),
  ],
  'folder.moved': [
    eventShape({
      subject: 'folder',
      meaning:
        'A folder was moved, with everything inside it (which sends nothing), into another folder or to the top.',
      data: z.strictObject({ changes: z.strictObject({ parentId: change(FolderId) }) }),
      example: { changes: { parentId: { from: null, to: exampleFolderId } } },
    }),
  ],
  'folder.deleted': [
    eventShape({
      subject: 'folder',
      meaning:
        'A folder was deleted from inside another folder or the top, each folder inside it sending its own deleted event and each document it moved to the Trash its own trashed event.',
      data: z.strictObject({ parentId: FolderId }),
      example: { parentId: exampleFolderId },
    }),
  ],
} as const;
