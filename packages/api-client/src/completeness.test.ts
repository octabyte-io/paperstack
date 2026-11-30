// The client covers exactly the public file: every public operation has a resource method under
// its area, and every resource method calls a public operation. Read from the outside: each method
// is called with a stand-in `fetch`, and the request it sends names the operation it reached.
import { describe, expect, it } from 'vitest';

import publicFile from '../../../apps/api/openapi.public.json' with { type: 'json' };
import { PaperStack } from './index.js';

const httpMethods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

/** Every public operation as `<area> <METHOD> <path>`. */
const publicOperations = Object.entries(publicFile.paths as Record<string, object>).flatMap(
  ([path, item]) =>
    Object.entries(item as Record<string, { tags?: string[] }>)
      .filter(([method]) => httpMethods.includes(method))
      .map(([method, { tags = [] }]) => `${tags.join(',')} ${method.toUpperCase()} ${path}`),
);

/** `Audit log` as the client spells the area: `auditLog`. */
const resourceOf = (area: string) =>
  area
    .replace(/ (\w)/g, (_, first: string) => first.toUpperCase())
    .replace(/^\w/, (first) => first.toLowerCase());

/** Every path value stands in as `{name}`, so the address sent reads back as the route. */
const routePath = new Proxy({}, { get: (_, name) => `{${String(name)}}` });

/** Calls every resource method of a client and reads back `<area> <METHOD> <path>` from each request. */
async function clientOperations(): Promise<string[]> {
  const sent: Request[] = [];
  const fetch = (request: Request) => {
    sent.push(request);
    return Promise.resolve(Response.json({}));
  };
  const ps = new PaperStack({ url: 'https://dms.example.com', fetch }) as unknown as Record<
    string,
    unknown
  >;
  const reached: string[] = [];
  for (const [resource, methods] of Object.entries(ps)) {
    if (typeof methods !== 'object' || methods === null) continue;
    for (const call of Object.values(
      methods as Record<string, (args: object) => Promise<unknown>>,
    )) {
      await call({ path: routePath });
      const request = sent.at(-1);
      const path = decodeURIComponent(new URL(request?.url ?? '').pathname);
      reached.push(`${resource} ${request?.method ?? ''} ${path}`);
    }
  }
  return reached;
}

describe('the client against the public file', () => {
  it('has a method for every public operation, under its area, and no method for anything else', async () => {
    const expected = publicOperations.map((operation) => {
      const [area = '', route] = operation.split(/ (?=[A-Z]+ \/)/);
      return `${resourceOf(area)} ${route ?? ''}`;
    });
    expect(publicOperations.length).toBeGreaterThan(50);
    expect((await clientOperations()).toSorted()).toEqual(expected.toSorted());
  });
});
