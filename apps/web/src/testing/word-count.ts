import type { Document } from '@/document-list';
import type { PluginUI } from '@/plugin-ui';
import type { PersonLooking } from '@/signed-in';

// Test fixtures for sandboxed sections: the community Word count plugin, which isn't official,
// the document it shows on and the person looking.

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };

/** The open document. */
export const invoice = {
  id: 'd1',
  title: 'Invoice',
  fileName: 'Invoice.pdf',
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 12,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'view',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-09-10T12:00:00.000Z',
  createdBy: sara,
  updatedAt: '2026-09-10T12:00:00.000Z',
  updatedBy: sara,
  tags: [],
  folder: null,
  values: [],
} satisfies Document;

/** Word count's frame page address. */
export const frameAddress = '/api/v1/plugins/word-count/ui/3f9a1c/frame';

/** Word count, with its one section `count` in a frame, and `fields` changed. */
export const wordCountUI = (fields: Partial<PluginUI> = {}): PluginUI => ({
  name: 'word-count',
  displayName: 'Word count',
  version: '1.2.0',
  file: null,
  css: null,
  frame: frameAddress,
  toolbar: [],
  actions: [],
  sections: [{ key: 'count', title: 'Word count', call: null, kind: 'read' }],
  tabs: [],
  facts: [],
  listActions: [],
  rowMenu: [],
  ...fields,
});

/** A viewer looking. */
export const omar: PersonLooking = {
  id: 'u7',
  name: 'Omar Ali',
  role: 'viewer',
  can: ['documents.view', 'documents.download'],
};
