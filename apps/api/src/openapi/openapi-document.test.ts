import { describe, expect, it } from 'vitest';
import { errorCodes } from '../api-pattern/error-codes.js';
import { createOpenApiDocuments } from './openapi-document.js';

describe('the OpenAPI document', () => {
  it('is OpenAPI 3.1, writing a nullable field as a type union', async () => {
    const { fullDocument: document } = await createOpenApiDocuments();

    expect(document.openapi).toBe('3.1.0');
    expect(JSON.stringify(document)).not.toContain('"nullable"');
    expect(document.components?.schemas?.FolderList).toMatchObject({
      properties: { nextCursor: { type: ['string', 'null'] } },
    });
    expect(document.components?.schemas?.Folder).toMatchObject({
      properties: { parentId: { anyOf: [{ type: 'string', format: 'uuid' }, { type: 'null' }] } },
    });
  });

  it("lists every error code in the Problem schema's code as one enum", async () => {
    const { fullDocument: document } = await createOpenApiDocuments();
    const code = (
      document.components?.schemas?.Problem as { properties: { code: { enum?: string[] } } }
    ).properties.code;

    expect(code).toMatchObject({ type: 'string' });
    expect(code.enum).toEqual(
      expect.arrayContaining([
        'validation_failed',
        'not_found',
        'bad_request',
        'internal_error',
        'not_signed_in',
        'not_allowed',
        'csrf_rejected',
        'rate_limited',
        'too_many_attempts',
        'document_not_found',
        'file_type_not_allowed',
      ]),
    );
    expect(new Set(code.enum).size).toBe(code.enum?.length);
  });

  it("lists every error code with its status in both documents' guide", async () => {
    const { fullDocument, publicDocument } = await createOpenApiDocuments();

    for (const document of [fullDocument, publicDocument]) {
      const guide = document.info.description ?? '';
      for (const [code, { status }] of Object.entries(errorCodes)) {
        expect(guide).toMatch(new RegExp(`\\| \`${code}\` \\| ${String(status)} \\|`));
      }
    }
  });

  it('is built without a database and describes /api/health from its response schema', async () => {
    const { fullDocument: document } = await createOpenApiDocuments();

    expect(document.paths['/api/health']?.get?.responses['200']).toMatchObject({
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: { status: { type: 'string', enum: ['ok'] }, version: { type: 'string' } },
          },
        },
      },
    });
  });

  it('describes the upload body as a form with one required binary file, answered by the uploaded document', async () => {
    const { fullDocument: document } = await createOpenApiDocuments();
    const upload = document.paths['/api/v1/documents']?.post;

    expect(upload?.requestBody).toEqual({
      required: true,
      content: {
        'multipart/form-data': {
          schema: {
            type: 'object',
            required: ['file'],
            additionalProperties: false,
            properties: { file: { type: 'string', format: 'binary' } },
          },
        },
      },
    });
    expect(upload?.responses['201']).toMatchObject({
      content: {
        'application/json': { schema: { $ref: '#/components/schemas/UploadedDocument' } },
      },
    });
    expect(document.components?.schemas?.UploadedDocument).toMatchObject({
      required: expect.arrayContaining(['id', 'title', 'duplicateOf']) as unknown,
      properties: {
        duplicateOf: { type: 'array', items: { $ref: '#/components/schemas/DuplicateMatch' } },
      },
    });
    expect(upload?.responses['415']).toMatchObject({
      description: expect.stringContaining('file_type_not_allowed') as unknown,
      content: {
        'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
      },
    });
    expect(document.components?.schemas?.Problem).toMatchObject({
      properties: { detectedType: { type: ['string', 'null'] } },
    });
    expect(document.components?.schemas?.Document).toMatchObject({
      required: [
        'id',
        'title',
        'fileName',
        'description',
        'mimeType',
        'sizeBytes',
        'versionNumber',
        'versionId',
        'thumbnailUrl',
        'thumbnailPending',
        'createdAt',
        'createdBy',
        'updatedAt',
        'updatedBy',
        'tags',
        'folder',
        'values',
        'level',
        'limited',
        'pluginsCanSee',
      ],
      properties: {
        sizeBytes: { type: 'integer' },
        versionNumber: { type: 'integer' },
        thumbnailUrl: { type: ['string', 'null'] },
        thumbnailPending: { type: 'boolean' },
        createdAt: { format: 'date-time' },
      },
    });
    expect(document.components?.schemas?.Document).not.toHaveProperty('properties.name');
    expect(document.components?.schemas?.Document).not.toHaveProperty('properties.duplicateOf');
    expect(document.components?.schemas?.DocumentPage).toMatchObject({
      properties: { items: { type: 'array', items: { $ref: '#/components/schemas/Document' } } },
    });
  });

  it('describes adding a version as answered by the uploaded document, with its duplicateOf', async () => {
    const { fullDocument: document } = await createOpenApiDocuments();
    const addVersion = document.paths['/api/v1/documents/{id}/versions']?.post;

    expect(addVersion?.responses['201']).toMatchObject({
      content: {
        'application/json': { schema: { $ref: '#/components/schemas/UploadedDocument' } },
      },
    });
  });

  it('describes one document as the Document shape, or a 404 problem', async () => {
    const { fullDocument: document } = await createOpenApiDocuments();
    const view = document.paths['/api/v1/documents/{id}']?.get;

    expect(view?.responses).toMatchObject({
      '200': {
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Document' } } },
      },
      '404': {
        content: {
          'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
        },
      },
    });
  });

  it('describes search with its search words rules and the documents list item with a snippet', async () => {
    const { fullDocument: document } = await createOpenApiDocuments();
    const search = document.paths['/api/v1/search']?.get;

    expect(search?.parameters).toMatchObject([
      { name: 'q', in: 'query', required: true },
      { name: 'tz', in: 'query', required: false },
      { name: 'cursor', in: 'query', required: false },
      { name: 'limit', in: 'query', required: false, schema: { default: 50, maximum: 100 } },
    ]);
    expect(JSON.stringify(search?.parameters)).toContain('at most 300 characters');
    expect(search?.responses['200']).toMatchObject({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/SearchResults' } } },
    });
    const schemas = document.components?.schemas;
    expect(schemas?.SearchResults).toMatchObject({
      properties: {
        items: { items: { $ref: '#/components/schemas/SearchResult' } },
        words: { items: { $ref: '#/components/schemas/UnderstoodSearchWord' } },
      },
    });
    expect(schemas?.Problem).toMatchObject({
      properties: { problems: { items: { $ref: '#/components/schemas/SearchWordProblem' } } },
    });
    const result = schemas?.SearchResult;
    expect(result).toMatchObject({
      properties: {
        ...(schemas?.Document as { properties: object }).properties,
        snippet: { type: 'array', items: { $ref: '#/components/schemas/SnippetQuote' } },
      },
    });
    expect((result as { required: string[] }).required).not.toContain('snippet');
    expect(schemas?.SnippetQuote).toMatchObject({
      type: 'object',
      properties: {
        parts: {
          type: 'array',
          items: {
            properties: { text: { type: 'string' }, match: { type: 'boolean' } },
            required: ['text', 'match'],
          },
        },
        cutBefore: { type: 'boolean' },
        cutAfter: { type: 'boolean' },
      },
      required: ['parts', 'cutBefore', 'cutAfter'],
    });
  });

  it("describes the documents list's field filter as a list of strings with its grammar and every condition word", async () => {
    const { fullDocument: document } = await createOpenApiDocuments();
    const field = document.paths['/api/v1/documents']?.get?.parameters?.find(
      (parameter) => 'name' in parameter && parameter.name === 'field',
    );

    expect(field).toMatchObject({
      in: 'query',
      required: false,
      schema: { type: 'array', items: { type: 'string' } },
    });
    const description = JSON.stringify(field);
    expect(description).toContain('<fieldId>:<condition>:<value>');
    for (const word of [
      'is',
      'contains',
      'lt',
      'gt',
      'between',
      'on',
      'before',
      'after',
      'any',
      'all',
      'empty',
      'filled',
    ]) {
      expect(description).toContain(`\`${word}\``);
    }
  });

  it('describes making a folder as the Folder shape, or a 409 problem carrying the existing Folder', async () => {
    const { fullDocument: document } = await createOpenApiDocuments();
    const create = document.paths['/api/v1/folders']?.post;

    expect(create?.responses).toMatchObject({
      '201': {
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Folder' } } },
      },
      '409': {
        content: {
          'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
        },
      },
    });
    expect(document.components?.schemas?.Problem).toMatchObject({
      properties: { folder: { $ref: '#/components/schemas/Folder' } },
    });
  });

  it('describes a download as binary bytes with their name and size, or a 401, 404 or 500 problem', async () => {
    const { fullDocument: document } = await createOpenApiDocuments();
    const download = document.paths['/api/v1/documents/{id}/download']?.get;
    const problem = {
      content: {
        'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
      },
    };

    expect(download?.responses).toMatchObject({
      '200': {
        content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
        headers: {
          'Content-Disposition': { schema: { type: 'string' } },
          'Content-Length': { schema: { type: 'integer' } },
        },
      },
      '401': problem,
      '404': problem,
      '500': problem,
    });
  });

  it("describes sign-in's refusals: wrong credentials, and a deactivated account next to the CSRF 403", async () => {
    const { fullDocument: document } = await createOpenApiDocuments();
    const signIn = document.paths['/api/v1/session']?.post;

    expect(signIn?.responses['401']).toMatchObject({
      description: 'Email or password is incorrect (invalid_credentials)',
    });
    expect(signIn?.responses['403']).toMatchObject({
      description:
        'Right password, but the membership is deactivated (membership_deactivated), or cross-site request refused (csrf_rejected)',
    });
  });

  it('describes the duplicate check as a required SHA-256 query answered by the documents keeping those bytes', async () => {
    const { fullDocument: document } = await createOpenApiDocuments();
    const check = document.paths['/api/v1/uploads/duplicates']?.get;

    expect(check?.parameters).toEqual([
      {
        name: 'sha256',
        in: 'query',
        required: true,
        schema: { type: 'string', pattern: '^[0-9a-f]{64}$' },
      },
    ]);
    expect(check?.responses['200']).toMatchObject({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/Duplicates' } } },
    });
    expect(document.components?.schemas?.Duplicates).toMatchObject({
      required: ['duplicateOf'],
      properties: {
        duplicateOf: { type: 'array', items: { $ref: '#/components/schemas/DuplicateMatch' } },
      },
    });
    expect(document.components?.schemas?.DuplicateMatch).toMatchObject({
      required: ['documentId', 'title', 'versionNumber', 'isCurrentVersion', 'inTrash'],
      additionalProperties: false,
    });
  });

  it('declares the problem response on every route', async () => {
    const { fullDocument: document } = await createOpenApiDocuments();
    const operations = Object.values(document.paths).flatMap((path) =>
      [path.get, path.post, path.put, path.patch, path.delete].filter((op) => op !== undefined),
    );

    expect(operations.length).toBeGreaterThan(0);
    for (const operation of operations) {
      expect(operation.responses.default).toEqual({
        description: 'Problem details',
        content: {
          'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
        },
      });
    }
    expect(document.paths['/api/v1/setup']?.post?.responses['403']).toEqual({
      description: 'Cross-site request refused (csrf_rejected)',
      content: {
        'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
      },
    });
    expect(document.paths['/api/v1/setup']?.get?.responses['403']).toBeUndefined();
    expect(document.components?.schemas?.Problem).toMatchObject({
      type: 'object',
      required: expect.arrayContaining(['type', 'title', 'status', 'detail', 'code']) as unknown,
    });
  });

  it("declares 403 not_allowed on every endpoint that needs an action, alongside the CSRF check's 403", async () => {
    const { fullDocument: document } = await createOpenApiDocuments();
    const problem = {
      content: {
        'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
      },
    };

    for (const operation of [
      document.paths['/api/v1/documents']?.get,
      document.paths['/api/v1/documents/{id}/preview']?.get,
      document.paths['/api/v1/uploads/limits']?.get,
      document.paths['/api/v1/uploads/duplicates']?.get,
      document.paths['/api/v1/memberships']?.get,
    ]) {
      expect(operation?.responses['403']).toEqual({
        description: "The caller's role doesn't allow this (not_allowed)",
        ...problem,
      });
    }
    expect(document.paths['/api/v1/documents']?.post?.responses['403']).toEqual({
      description:
        "The caller's level in the folder doesn't allow this (level_too_low)\n\nThe caller's role doesn't allow this (not_allowed), or cross-site request refused (csrf_rejected)",
      ...problem,
    });
    expect(document.paths['/api/v1/documents/{id}/download']?.get?.responses['403']).toEqual({
      description:
        "The caller's level in the folder doesn't allow this (level_too_low)\n\nThe caller's role doesn't allow this (not_allowed)",
      ...problem,
    });
    expect(document.paths['/api/v1/documents']?.get?.responses['403']).not.toMatchObject({
      description: expect.stringContaining('not_for_plugins') as unknown,
    });
  });

  it('declares 403 not_for_plugins on every public endpoint about the person calling', async () => {
    const { publicDocument: document } = await createOpenApiDocuments();
    const refusing = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.entries(item).flatMap(([method, operation]) =>
        JSON.stringify((operation as { responses?: unknown }).responses ?? {}).includes(
          'not_for_plugins',
        )
          ? [`${method.toUpperCase()} ${path}`]
          : [],
      ),
    );

    expect(refusing.sort()).toEqual([
      'DELETE /api/v1/exports/{id}',
      'GET /api/v1/exports',
      'GET /api/v1/exports/{id}',
      'GET /api/v1/exports/{id}/download',
      'GET /api/v1/me',
      'POST /api/v1/exports',
      'POST /api/v1/exports/preview',
      'POST /api/v1/exports/{id}/cancel',
    ]);
    expect(document.paths['/api/v1/me']?.get?.responses['403']).toEqual({
      description: 'Never for a plugin token: it is about the person calling (not_for_plugins)',
      content: {
        'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
      },
    });
  });

  it("lists every action name in the signed-in answer's can", async () => {
    const { fullDocument: document } = await createOpenApiDocuments();

    const me = document.paths['/api/v1/me']?.get?.responses['200'] as unknown as {
      content: { 'application/json': { schema: unknown } };
    };

    expect(me.content['application/json'].schema).toMatchObject({
      required: expect.arrayContaining(['can']) as unknown,
      properties: {
        can: {
          type: 'array',
          items: {
            type: 'string',
            enum: [
              'documents.view',
              'documents.download',
              'documents.upload',
              'documents.edit',
              'documents.delete',
              'documents.manageAccess',
              'trash.deleteForGood',
              'folders.manage',
              'folders.delete',
              'folders.manageAccess',
              'tags.create',
              'tags.manage',
              'fields.manage',
              'team.view',
              'team.invite',
              'team.changeRole',
              'team.deactivate',
              'organization.editSettings',
              'organization.export',
              'email.sendTest',
              'audit.view',
              'accessTokens.manageAll',
              'plugins.manage',
              'system.view',
            ],
          },
        },
      },
    });
  });

  it('describes the 429 pause on invite link lookup and accept', async () => {
    const { fullDocument: document } = await createOpenApiDocuments();

    for (const path of ['/api/v1/invites/lookup', '/api/v1/invites/accept']) {
      expect(document.paths[path]?.post?.responses['429']).toEqual({
        description:
          'Too many lookup or accept tries from this IP: paused for 15 minutes, see Retry-After (too_many_attempts)',
        headers: {
          'retry-after': {
            description: 'Seconds until tries are let through again',
            schema: { type: 'integer' },
          },
        },
        content: {
          'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
        },
      });
    }
    expect(document.paths['/api/v1/invites']?.post?.responses['429']).toBeUndefined();
  });
});
