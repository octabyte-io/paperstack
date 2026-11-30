import type { OpenAPIObject } from '@nestjs/swagger';
import { methods, routeOf } from './document-routes.js';

const schemaRef = '#/components/schemas/';

/**
 * Lets an access token call every public endpoint: declares the bearer scheme on each operation
 * not in `internalRoutes`, and a server at the address the document is read from, so "try it"
 * calls the same install. Internal endpoints never take a token, so they declare no scheme.
 */
export function declareAccessToken(document: OpenAPIObject, internalRoutes: Set<string>): void {
  document.servers = [{ url: '/', description: 'This PaperStack install' }];
  document.components = {
    ...document.components,
    securitySchemes: {
      ...document.components?.securitySchemes,
      accessToken: {
        type: 'http',
        scheme: 'bearer',
        description:
          'An access token (`pst_…`), sent as `Authorization: Bearer pst_…`. It acts as the user who made it, within its scopes.',
      },
    },
  };
  for (const [path, item] of Object.entries(document.paths)) {
    for (const method of methods) {
      const operation = item[method];
      if (operation && !internalRoutes.has(routeOf(path, method))) {
        operation.security = [{ accessToken: [] }];
      }
    }
  }
}

/** The names of the component schemas `value` points at, and of every schema those point at. */
function schemasReachedFrom(value: unknown, schemas: Record<string, unknown>): Set<string> {
  const reached = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (typeof node !== 'object' || node === null) return;
    for (const [key, child] of Object.entries(node)) {
      if (key !== '$ref' || typeof child !== 'string') {
        visit(child);
        continue;
      }
      const name = child.slice(schemaRef.length);
      if (child.startsWith(schemaRef) && !reached.has(name)) {
        reached.add(name);
        visit(schemas[name]);
      }
    }
  };
  visit(value);
  return reached;
}

/**
 * The public OpenAPI document: the full one minus every operation in `internalRoutes` (and a path
 * left with none), and minus the schemas only those operations used. Everything else is kept as is.
 */
export function publicPartOf(document: OpenAPIObject, internalRoutes: Set<string>): OpenAPIObject {
  const paths = Object.fromEntries(
    Object.entries(document.paths).flatMap(([path, item]) => {
      const kept = Object.fromEntries(
        Object.entries(item).filter(([key]) => !internalRoutes.has(routeOf(path, key))),
      );
      return methods.some((method) => method in kept) ? [[path, kept]] : [];
    }),
  );
  const schemas = document.components?.schemas ?? {};
  const usedByAnyRoute = schemasReachedFrom(document.paths, schemas);
  const usedByPublic = schemasReachedFrom(paths, schemas);
  const onlyInternal = (name: string) => usedByAnyRoute.has(name) && !usedByPublic.has(name);
  return structuredClone({
    ...document,
    paths,
    components: {
      ...document.components,
      schemas: Object.fromEntries(Object.entries(schemas).filter(([name]) => !onlyInternal(name))),
    },
  });
}
