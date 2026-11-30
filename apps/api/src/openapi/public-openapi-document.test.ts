import type { INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { OpenAPIObject } from '@nestjs/swagger';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { internalReasonOf } from '../api-pattern/internal-endpoint.js';
import { RouteList } from '../api-pattern/routes.js';
import { startApi } from '../start-api.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { createOpenApiDocuments } from './openapi-document.js';

type Operation = Record<string, unknown>;

/** Every operation of a document by `METHOD /path`, as the router writes it (`:id`, not `{id}`). */
function operationsOf(document: OpenAPIObject): Map<string, Operation> {
  const operations = new Map<string, Operation>();
  for (const [path, item] of Object.entries(document.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      const route = `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`;
      operations.set(route, operation as Operation);
    }
  }
  return operations;
}

/** The component schemas `value` points at, and every schema those point at in turn. */
function schemasReachedFrom(value: unknown, schemas: Record<string, unknown>): Set<string> {
  const reached = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (typeof node !== 'object' || node === null) return;
    for (const [key, child] of Object.entries(node)) {
      if (key === '$ref' && typeof child === 'string') {
        const name = child.replace('#/components/schemas/', '');
        if (!reached.has(name)) {
          reached.add(name);
          visit(schemas[name]);
        }
      } else visit(child);
    }
  };
  visit(value);
  return reached;
}

describe('the public OpenAPI document', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let fullDocument: OpenAPIObject;
  let publicDocument: OpenAPIObject;

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(testApiEnv(database.getConnectionUri()), { createApp: swapProviders() });
    ({ fullDocument, publicDocument } = await createOpenApiDocuments());
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  /** The routes the running api marks internal, read off the one internal marker. */
  const internalRoutes = () => {
    const reflector = api.get(Reflector);
    return api
      .get(RouteList)
      .all()
      .filter(({ targets }) => internalReasonOf(reflector, targets) !== undefined)
      .map(({ route }) => route);
  };

  it('is the full document minus the internal routes, operation for operation', () => {
    const internal = internalRoutes();
    const full = operationsOf(fullDocument);
    const kept = operationsOf(publicDocument);

    expect(internal).toEqual(expect.arrayContaining(['POST /api/v1/session', 'GET /api/health']));
    expect([...full.keys()].filter((route) => !kept.has(route)).sort()).toEqual(
      internal.filter((route) => full.has(route)).sort(),
    );
    for (const [route, operation] of kept) expect(operation).toEqual(full.get(route));
    expect(publicDocument.paths['/api/health']).toBeUndefined();
    expect(publicDocument.paths['/api/v1/me']?.get).toBeDefined();
  });

  it('keeps the schemas its operations use and drops the ones only internal routes used', () => {
    const fullSchemas = fullDocument.components?.schemas ?? {};
    const reachedFromPublic = schemasReachedFrom(publicDocument.paths, fullSchemas);
    const onlyInternal = [...schemasReachedFrom(fullDocument.paths, fullSchemas)].filter(
      (name) => !reachedFromPublic.has(name),
    );
    const publicSchemas = publicDocument.components?.schemas ?? {};

    expect(onlyInternal.length).toBeGreaterThan(0);
    expect(Object.keys(publicSchemas).sort()).toEqual(
      Object.keys(fullSchemas)
        .filter((name) => !onlyInternal.includes(name))
        .sort(),
    );
    for (const [name, schema] of Object.entries(publicSchemas)) {
      expect(schema).toEqual(fullSchemas[name]);
    }
    expect(publicSchemas).toHaveProperty('Problem');
    expect(publicSchemas).toHaveProperty('Document');
  });

  it('matches the full document everywhere else', () => {
    const withoutPathsAndSchemas = (document: OpenAPIObject) => ({
      ...document,
      paths: undefined,
      components: { ...document.components, schemas: undefined },
    });

    expect(withoutPathsAndSchemas(publicDocument)).toEqual(withoutPathsAndSchemas(fullDocument));
  });

  it('declares the access token bearer scheme on every operation, and a server at this address', () => {
    expect(publicDocument.components?.securitySchemes?.accessToken).toMatchObject({
      type: 'http',
      scheme: 'bearer',
      description: expect.stringContaining('pst_') as unknown,
    });
    for (const [route, operation] of operationsOf(publicDocument)) {
      expect({ route, security: operation.security }).toEqual({
        route,
        security: [{ accessToken: [] }],
      });
    }
    expect(publicDocument.servers).toMatchObject([{ url: '/' }]);
  });

  it("declares no bearer scheme on the full document's internal routes", () => {
    expect(fullDocument.paths['/api/v1/session']?.post?.security).toBeUndefined();
  });
});
