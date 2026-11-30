import type { OpenAPIObject } from '@nestjs/swagger';
import { apiAreas } from '../api-pattern/api-areas.js';
import { methods, routeOf } from './document-routes.js';

const areaNames: ReadonlySet<string> = new Set(apiAreas.map(({ name }) => name));

/**
 * What keeps the document's endpoints from being properly named in the API docs, one line per
 * fault, each naming its route (`GET /api/v1/tags/:id`): an operation with no hand-written id or
 * no summary, a public one (not in `internalRoutes`) without exactly one area from the list, and
 * an operation id two routes share. Empty when there is none.
 */
export function undocumentedEndpoints(
  document: OpenAPIObject,
  internalRoutes: ReadonlySet<string>,
): string[] {
  const faults: string[] = [];
  const routesById = new Map<string, string[]>();
  for (const [path, item] of Object.entries(document.paths)) {
    for (const method of methods) {
      const operation = item[method];
      if (!operation) continue;
      const route = routeOf(path, method);
      const id = operation.operationId?.trim();
      if (id) routesById.set(id, [...(routesById.get(id) ?? []), route]);
      else faults.push(`${route} has no operation id`);
      if (!operation.summary?.trim()) faults.push(`${route} has no summary`);
      if (internalRoutes.has(route)) continue;
      const tags = operation.tags ?? [];
      if (tags.length === 0) faults.push(`${route} is public but names no area`);
      else if (tags.length > 1 || !areaNames.has(tags[0] ?? '')) {
        faults.push(
          `${route} is public but names ${tags.join(', ')} instead of one area from the list`,
        );
      }
    }
  }
  for (const [id, routes] of routesById) {
    if (routes.length > 1) faults.push(`operation id ${id} is used by ${routes.join(' and ')}`);
  }
  return faults;
}
