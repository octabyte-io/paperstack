// A refusal the in-memory PaperStack answers with: the same RFC 9457 problem body as the real api
// (`type`, `title`, `status`, `detail`, `code`, plus the members some codes carry), each code at
// the status the public file lists for it.
import { STATUS_CODES } from 'node:http';

import { statusOf } from './public-file.js';

/** The code of a call the test environment can't answer yet; the real api never sends it. */
export const notSupported = 'not_supported_in_test_environment';

/** Thrown by an answer to refuse the call; the server turns it into a problem answer. */
export class Refusal extends Error {
  readonly status: number;

  constructor(
    readonly code: string,
    readonly detail: string,
    readonly members: Readonly<Record<string, unknown>> = {},
    readonly headers: Readonly<Record<string, string>> = {},
  ) {
    super(detail);
    this.status = code === notSupported ? 501 : statusOf(code);
  }

  /** The problem body, as the real api sends it. */
  get problem() {
    return {
      type: 'about:blank',
      title: STATUS_CODES[this.status] ?? 'Error',
      status: this.status,
      detail: this.detail,
      code: this.code,
      ...this.members,
    };
  }

  /** The problem answer, as the real api sends it. */
  answer(): Response {
    return new Response(JSON.stringify(this.problem), {
      status: this.status,
      headers: { ...this.headers, 'content-type': 'application/problem+json' },
    });
  }
}

/** One bad input field and what is wrong with it, as `validation_failed` lists them. */
export interface FieldError {
  readonly field: string;
  readonly message: string;
}

/** The `400 validation_failed` listing every bad field at once, worded as the real api words it. */
export function validationFailed(errors: readonly FieldError[]): Refusal {
  const count = errors.length === 1 ? 'One field needs' : `${String(errors.length)} fields need`;
  return new Refusal('validation_failed', `${count} fixing.`, { errors });
}
