import type { Middleware } from 'openapi-fetch';

/** Whether an api answer (`status` and its parsed `body`) is the problem `httpStatus` with `code`. */
export function isProblem(
  status: number | undefined,
  body: unknown,
  httpStatus: number,
  code: string,
): boolean {
  return status === httpStatus && (body as { code?: unknown } | undefined)?.code === code;
}

/**
 * Part of the shared browser-side api client: calls `react` when any call answers the problem
 * `httpStatus` with `code` (or any of several codes), except calls to `exceptPath`. The answer
 * still reaches the caller.
 */
export function reactToProblem(
  httpStatus: number,
  code: string | readonly string[],
  react: () => void,
  exceptPath?: string,
): Middleware {
  return {
    async onResponse({ schemaPath, response }) {
      if (response.status !== httpStatus || schemaPath === exceptPath) return;
      const problem: unknown = await response
        .clone()
        .json()
        .catch(() => undefined);
      const codes = typeof code === 'string' ? [code] : code;
      if (codes.some((one) => isProblem(response.status, problem, httpStatus, one))) react();
    },
  };
}
