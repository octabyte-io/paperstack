// The resource methods (`ps.documents.list`, `ps.documents.addTag`, ...): made at run time from the
// generated table of each area's methods and their routes, each one a call through `ps.request`.
// Nothing here names a single endpoint.
import type { Answer, CallOptions, RequestRest, Route } from './route-types.js';
import { resources } from './routes.gen.js';

export type Table = typeof resources;

/** A resource method: takes what its route takes and resolves to its answer body. */
export type ResourceMethod<R extends Route> = (...rest: RequestRest<R>) => Promise<Answer<R>>;

/** Every area's methods, such as `documents.addTag`, each typed by the route it calls. */
export type Resources = {
  readonly [Area in keyof Table]: {
    readonly [
      Name in keyof Table[Area] as Table[Area][Name] extends Route ? Name : never
    ]: Table[Area][Name] extends Route ? ResourceMethod<Table[Area][Name]> : never;
  };
};

/** How a method reaches the client: the same calling path as `ps.request`. */
export type ResourceCall = (
  route: string,
  args?: unknown,
  options?: CallOptions,
) => Promise<unknown>;

/** Every area's methods, each calling its route through `call`. */
export function resourcesOf(call: ResourceCall): Resources {
  const methodsOf = (methods: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(methods).map(([name, route]) => [
        name,
        (args?: unknown, options?: CallOptions) => call(route, args, options),
      ]),
    );
  return Object.fromEntries(
    Object.entries(resources).map(([area, methods]) => [area, methodsOf(methods)]),
  ) as unknown as Resources;
}
