// The two errors a call can fail with, so one `instanceof` check covers every refusal.
import type { components } from './operations.gen.js';

export type ServerProblem = components['schemas']['Problem'];

/**
 * Every error code PaperStack is known to answer with, plus `unexpected_response`, the only one the
 * client makes itself (for an answer that is not a PaperStack answer).
 */
export type ErrorCode = ServerProblem['code'] | 'unexpected_response';

/** A known code, or any other string, so a newer server's new code still type-checks. */
export type AnyErrorCode = ErrorCode | (string & {});

/** An RFC 9457 problem body: the fields every refusal has, and the extra members some carry. */
export type Problem = Omit<ServerProblem, 'code'> & { code: AnyErrorCode };

/** A call PaperStack refused, or answered with something that is not a PaperStack answer. */
export class PaperStackError extends Error {
  override readonly name = 'PaperStackError';
  /** The answer's HTTP status. */
  readonly status: number;
  /** What went wrong, such as `tag_not_found`. */
  readonly code: AnyErrorCode;
  /** What went wrong, in words. */
  readonly detail: string;
  /** The whole problem body, with any extra members such as the clashing `tag`. */
  readonly problem: Problem;
  /** The answer's headers, such as `Retry-After` after a 429. */
  readonly headers: Headers;
  /** For `unexpected_response` only: the start of the answer's raw text, to see what came back. */
  readonly rawText: string | undefined;

  constructor(problem: Problem, headers: Headers, rawText?: string) {
    super(`${problem.code}: ${problem.detail}`);
    this.status = problem.status;
    this.code = problem.code;
    this.detail = problem.detail;
    this.problem = problem;
    this.headers = headers;
    this.rawText = rawText;
  }
}

/**
 * A call that got no answer at all: a wrong address, the server down, or the connection dropped.
 * The error `fetch` gave is its `cause`.
 */
export class PaperStackConnectionError extends Error {
  override readonly name = 'PaperStackConnectionError';

  constructor(address: string, cause: unknown) {
    super(`Could not reach ${address}: ${cause instanceof Error ? cause.message : String(cause)}`, {
      cause,
    });
  }
}
