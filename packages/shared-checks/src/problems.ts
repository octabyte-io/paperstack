// How the shared checks read a refusal: the `PaperStackError` the real api-client throws, its
// problem compared whole except for `detail`, whose wording may differ between the two sides.
import { STATUS_CODES } from 'node:http';

import { PaperStackError } from '@octabyte-io/paperstack-api-client';
import { expect } from 'vitest';

/** What `call` was refused with; fails when it wasn't refused. */
export function refusalOf(call: Promise<unknown>): Promise<PaperStackError> {
  return call.then(
    () => {
      throw new Error('The call was not refused.');
    },
    (error: unknown) => {
      if (!(error instanceof PaperStackError)) throw error;
      return error;
    },
  );
}

/**
 * Checks `refused` is the problem PaperStack answers with `status` and `code`, carrying exactly
 * `members` besides: the same status, code and problem shape on both sides, any `detail`.
 */
export function expectProblem(
  refused: PaperStackError,
  status: number,
  code: string,
  members: Readonly<Record<string, unknown>> = {},
): void {
  const { detail, ...problem } = refused.problem;
  expect(refused.status).toBe(status);
  expect(typeof detail).toBe('string');
  expect(problem).toEqual({
    type: 'about:blank',
    title: STATUS_CODES[status],
    status,
    code,
    ...members,
  });
}

/** The fields a `400 validation_failed` lists, each with its message. */
export const fieldErrors = (...errors: readonly (readonly [string, string])[]) => ({
  errors: errors.map(([field, message]) => ({ field, message })),
});
