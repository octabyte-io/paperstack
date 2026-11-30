// Telling a refused call apart from any other error, in a plugin's server code.

/** What PaperStack answered a call it refused: the HTTP status, the error code and its words. */
export interface Refusal {
  readonly status: number;
  /** What went wrong, such as `document_not_found` or `insufficient_scope`. */
  readonly code: string;
  readonly detail: string;
}

/**
 * The refusal `error` is, when PaperStack refused the call (the api-client's `PaperStackError`),
 * else `undefined`: a timeout, a network error, a bug. Told by the error's name and fields rather
 * than `instanceof`, so it holds whichever copy of the api-client made the error.
 */
export function refusalOf(error: unknown): Refusal | undefined {
  if (!(error instanceof Error) || error.name !== 'PaperStackError') return undefined;
  const { status, code, detail } = error as Error & Partial<Record<keyof Refusal, unknown>>;
  if (typeof status !== 'number' || typeof code !== 'string') return undefined;
  return { status, code, detail: typeof detail === 'string' ? detail : error.message };
}
