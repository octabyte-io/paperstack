import { describe, expect, it } from 'vitest';
import { createOpenApiDocuments } from './openapi-document.js';

type Operation = { operationId?: string; summary?: string; tags?: string[] };

/** Every operation of a document, with its method and path. */
const operationsOf = (document: { paths: Record<string, object> }) =>
  Object.entries(document.paths).flatMap(([path, item]) =>
    Object.entries(item as Record<string, Operation>).map(([method, operation]) => ({
      route: `${method.toUpperCase()} ${path}`,
      operation,
    })),
  );

/** A hand-written operation id: verb then noun, in camelCase. */
const handWrittenId = /^[a-z]+(?:[A-Z][a-z]*)+$/;
/** A verb-first summary in sentence case, with no full stop. */
const shortSummary = /^[A-Z][^.]*[^.\s]$/;
/** The API docs' areas, in their fixed order. */
const fixedAreas = [
  'Me',
  'Documents',
  'Versions',
  'Search',
  'Folders',
  'Tags',
  'Fields',
  'Access',
  'Trash',
  'Team',
  'Audit log',
  'Exports',
  'Organization',
];

describe('the names of endpoints in the OpenAPI document', () => {
  it('lists the 13 areas in their fixed order, then the Events tag, each with a description', async () => {
    const { fullDocument, publicDocument } = await createOpenApiDocuments();

    for (const document of [fullDocument, publicDocument]) {
      expect(document.tags?.map((tag) => tag.name)).toEqual([...fixedAreas, 'Events']);
      for (const tag of document.tags ?? []) expect(tag.description).toMatch(/\S/);
    }
  });

  it('gives every public operation a unique hand-written id, a summary, one area and a description', async () => {
    const { publicDocument: document } = await createOpenApiDocuments();
    const areas = new Set(fixedAreas);
    const operations = operationsOf(document);

    expect(operations.length).toBeGreaterThan(50);
    for (const { route, operation } of operations) {
      expect(operation, route).toMatchObject({
        operationId: expect.stringMatching(handWrittenId) as unknown,
        summary: expect.stringMatching(shortSummary) as unknown,
        description: expect.stringMatching(/\S/) as unknown,
        tags: [expect.toSatisfy((tag: string) => areas.has(tag))],
      });
    }
    const ids = operations.map(({ operation }) => operation.operationId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives every internal route a hand-written id and a summary, and no area', async () => {
    const { fullDocument, publicDocument } = await createOpenApiDocuments();
    const publicRoutes = new Set(operationsOf(publicDocument).map(({ route }) => route));
    const internal = operationsOf(fullDocument).filter(({ route }) => !publicRoutes.has(route));

    expect(internal.length).toBeGreaterThan(25);
    for (const { route, operation } of internal) {
      expect(operation, route).toMatchObject({
        operationId: expect.stringMatching(handWrittenId) as unknown,
        summary: expect.stringMatching(shortSummary) as unknown,
      });
      expect(operation.tags ?? [], route).toEqual([]);
    }
  });

  it('leaves no operation id made from class and method names, and no id twice', async () => {
    const { fullDocument } = await createOpenApiDocuments();
    const ids = operationsOf(fullDocument).map(({ operation }) => operation.operationId);

    expect(ids.filter((id) => id === undefined || id.includes('_'))).toEqual([]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('names endpoints by verb then noun, never from class or method names', async () => {
    const { fullDocument: document } = await createOpenApiDocuments();

    expect(document.paths['/api/v1/documents']?.get).toMatchObject({
      operationId: 'listDocuments',
      summary: 'List documents',
      tags: ['Documents'],
    });
    expect(document.paths['/api/v1/documents']?.post?.operationId).toBe('uploadDocument');
    expect(document.paths['/api/v1/documents/{id}']?.delete?.operationId).toBe(
      'moveDocumentToTrash',
    );
    expect(document.paths['/api/v1/documents/{id}/versions']?.post?.operationId).toBe(
      'addDocumentVersion',
    );
    expect(document.paths['/api/v1/documents/{id}/versions/{number}/thumbnail']?.get?.tags).toEqual(
      ['Versions'],
    );
    expect(document.paths['/api/v1/uploads/limits']?.get?.tags).toEqual(['Documents']);
    expect(document.paths['/api/v1/fields/{id}/options']?.post).toMatchObject({
      operationId: 'createFieldOption',
      tags: ['Fields'],
    });
    expect(document.paths['/api/v1/trash/{id}']?.delete?.operationId).toBe('deleteDocumentForGood');
    expect(document.paths['/api/v1/memberships']?.get?.tags).toEqual(['Team']);
    expect(document.paths['/api/v1/organization/logo/{logoId}']?.get?.tags).toEqual([
      'Organization',
    ]);
    expect(document.paths['/api/v1/session']?.post).toMatchObject({
      operationId: 'signIn',
      summary: 'Sign in',
    });
  });
});
