import { describe, expect, it } from 'vitest';

import { comparedPart } from './oasdiff-input.ts';

const answers = { responses: { '200': { description: 'Done' } } };

/** A hand-written public API file: one event, and three paths, some operations marked experimental. */
const publicFile = `${JSON.stringify(
  {
    openapi: '3.1.0',
    info: { title: 'PaperStack API', version: '1' },
    webhooks: { 'folder.moved v1': { post: { summary: 'folder.moved, version 1' } } },
    paths: {
      '/api/v1/documents': {
        get: { operationId: 'listDocuments', ...answers },
        post: { operationId: 'uploadDocument', 'x-experimental': true, ...answers },
      },
      '/api/v1/previews': {
        parameters: [{ name: 'id', in: 'query' }],
        get: { operationId: 'listPreviews', 'x-experimental': true, ...answers },
      },
      '/api/v1/folders': { get: { operationId: 'listFolders', ...answers } },
    },
    components: { schemas: { Folder: { type: 'object' } } },
  },
  null,
  2,
)}\n`;

describe('the part of the public API file oasdiff compares', () => {
  const compared = JSON.parse(comparedPart(publicFile)) as Record<string, unknown>;

  it('leaves out every operation marked x-experimental, and a path left with none', () => {
    expect(compared.paths).toEqual({
      '/api/v1/documents': { get: { operationId: 'listDocuments', ...answers } },
      '/api/v1/folders': { get: { operationId: 'listFolders', ...answers } },
    });
  });

  it('leaves out the events, judged by the event catalogue checker', () => {
    expect(compared.webhooks).toBeUndefined();
  });

  it('keeps everything else as it is', () => {
    expect(compared.info).toEqual({ title: 'PaperStack API', version: '1' });
    expect(compared.components).toEqual({ schemas: { Folder: { type: 'object' } } });
  });
});
