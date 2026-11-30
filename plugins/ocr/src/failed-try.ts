// What OCR does once a try of a page's read fails: the one place that decides it, kept plain so it
// is checked without a slow page.

/** How many tries PaperStack gives a job item, so how many each page's read gets. */
export const triesInAll = 5;

/** A failed try of a page's read. */
export interface FailedTry {
  /** Which try of its page it was, the first being 1. */
  readonly tries: number;
  /** Whether it went past its time limit. */
  readonly timedOut: boolean;
  /** Whether trying again can't help (a broken file, a page too big, a program missing). */
  readonly hopeless: boolean;
}

/**
 * What follows a failed try: `try_again` while the page has tries left; at its last, `too_slow`
 * when that try timed out (the page is skipped as too slow to read, the other pages carry on), or
 * `failed`. A hopeless failure is `failed` at once.
 */
export function afterFailedTry({ tries, timedOut, hopeless }: FailedTry) {
  if (hopeless) return 'failed';
  if (tries < triesInAll) return 'try_again';
  return timedOut ? 'too_slow' : 'failed';
}
