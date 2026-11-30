/** The methods an OpenAPI path item may hold an operation under. */
export const methods = [
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
] as const;

/** `METHOD /path` as the router writes it (`:id`), for a document path (`{id}`) and method. */
export const routeOf = (path: string, method: string) =>
  `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`;
