import { z } from 'zod';
import type { AlertTone } from '@paperstack/ui/components/alert';

/** The parts of an api problem response the forms read. */
export const Problem = z.object({
  code: z.string(),
  detail: z.string(),
  errors: z.array(z.object({ field: z.string(), message: z.string() })).optional(),
  /** With `internal_error`: the id of the request, for the person to quote as a reference. */
  requestId: z.string().optional(),
});

/** What a banner says when PaperStack's server had a problem or didn't answer. */
export const serverTroubleText =
  "PaperStack's server had a problem or didn't answer. Try again in a moment.";

/** What a banner or note says when the api refused because the signed-in role may not do this. */
export const notAllowedText = "Your role doesn't allow this.";

/**
 * What a banner or note says when the api refused because the person's level in the folder
 * doesn't allow this (`level_too_low`), as the api words it: the page soft-refreshes meanwhile.
 */
export const levelTooLowText = "Your level in this folder doesn't allow this.";

/** What a refusal by the role or the level says, by problem code: the start of a refusal table. */
export const refusedTexts = [
  ['not_allowed', notAllowedText],
  ['level_too_low', levelTooLowText],
] as const;

/** Said when the document acted on was deleted meanwhile. */
export const documentNotAvailableText = "This document isn't available";

/**
 * Said when a folder acted on, or aimed at, went away meanwhile: deleted, or now hidden from the
 * person (the two look the same).
 */
export const folderNotAvailableText = "This folder isn't available any more.";

/** A short message across the top of a form; red unless it says otherwise. */
export interface Banner {
  tone?: AlertTone;
  title: string;
  text?: string;
}

/**
 * Whole minutes left from a `Retry-After` header in seconds, rounded up (at least 1), or
 * `fallback` when the header is missing or not a number.
 */
function minutesToWait(retryAfter: string | null, fallback: number): number {
  const seconds = Number(retryAfter);
  if (retryAfter === null || retryAfter === '' || !Number.isFinite(seconds)) return fallback;
  return Math.max(1, Math.ceil(seconds / 60));
}

/** How long a pause lasts on the api, for when it doesn't say. */
const pauseMinutes = 15;

/** How {@link tryAgainIn} words a pause the api reports less exactly. */
interface TryAgainOptions {
  /** Minutes to say when the header is missing; 15 unless given. */
  fallbackMinutes?: number;
  /** Says "about N minutes", for a pause the api counts loosely. */
  about?: boolean;
}

/**
 * "Try again in N minutes." from a `Retry-After` header in seconds: whole minutes, rounded up, at
 * least 1.
 */
export function tryAgainIn(
  retryAfter: string | null,
  { fallbackMinutes = pauseMinutes, about = false }: TryAgainOptions = {},
): string {
  const minutes = minutesToWait(retryAfter, fallbackMinutes);
  return `Try again in ${about ? 'about ' : ''}${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}.`;
}

/**
 * The wait a flood-limit refusal (`429 rate_limited`) asks for, in whole seconds rounded up, from
 * its `Retry-After` header; `undefined` when the header is missing or not a wait in seconds (at
 * least 1). The upload queue counts down from it.
 */
export function secondsToWait(retryAfter: string | null | undefined): number | undefined {
  const seconds = Number(retryAfter);
  if ((retryAfter ?? '').trim() === '' || !Number.isFinite(seconds) || seconds <= 0)
    return undefined;
  return Math.ceil(seconds);
}

/** "N seconds" under a minute, else "N minutes", rounded up; "1 second" and "1 minute" alone. */
export function waitWords(seconds: number): string {
  if (seconds < 60) return seconds === 1 ? '1 second' : `${String(seconds)} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? '1 minute' : `${String(minutes)} minutes`;
}

/** "Try again in N seconds." (minutes from 60 seconds) from `Retry-After`, or "in a moment" without one. */
function tryAgainAfter(retryAfter: string | null | undefined): string {
  const seconds = secondsToWait(retryAfter);
  return `Try again in ${seconds === undefined ? 'a moment' : waitWords(seconds)}.`;
}

/**
 * What any place shows, where its errors show, when the api's flood limit refused a call
 * (`429 rate_limited`), from the answer's `Retry-After` header. The text is fixed: it doesn't
 * count down.
 */
export function tooManyRequestsText(retryAfter: string | null | undefined): string {
  return `Too many requests. ${tryAgainAfter(retryAfter)}`;
}

/** What the search results say when the flood limit refused the search. */
export function tooManySearchesText(retryAfter: string | null): string {
  return `Too many searches right now. ${tryAgainAfter(retryAfter)}`;
}

/**
 * The shared "Too many requests. Try again in N seconds." when `body`, an answer of the shared
 * browser-side client, is the flood limit's refusal (the client words its `detail` with the wait,
 * see `wordRateLimits`); `undefined` for any other answer, or none.
 */
export function rateLimitedText(body: unknown): string | undefined {
  const problem = Problem.safeParse(body);
  return problem.success && problem.data.code === 'rate_limited' ? problem.data.detail : undefined;
}

/**
 * What a place shows when a call failed with no message of its own: the flood limit's wait when
 * the api refused it as too many requests ({@link rateLimitedText}), else `otherwise`
 * ({@link serverTroubleText} unless given), followed by a short reference to quote when the api
 * had an unexpected error. `body` is the api's answer, or `undefined` when it
 * didn't answer.
 */
export function troubleText(body: unknown, otherwise = serverTroubleText): string {
  const reference = referenceOf(body);
  return rateLimitedText(body) ?? (reference ? `${otherwise} Reference: ${reference}` : otherwise);
}

/** How many characters of a request id the app shows: enough to find it in the logs. */
const referenceLength = 8;

/**
 * The short reference of an unexpected error (`500 internal_error`): the start of the request id
 * the api answered with, which the person can quote and the admin finds in the logs; `undefined`
 * for any other answer.
 */
function referenceOf(body: unknown): string | undefined {
  const problem = Problem.safeParse(body);
  if (!problem.success || problem.data.code !== 'internal_error') return undefined;
  return problem.data.requestId?.slice(0, referenceLength);
}

/** A red banner titled `title` saying what {@link troubleText} says for the api's answer `body`. */
export const troubleBanner = (title: string, body?: unknown) =>
  ({ tone: 'danger', title, text: troubleText(body) }) satisfies Banner;

/** A banner title counting the fields to fix. */
export function fieldsNeedFixing(count: number): string {
  return count === 1 ? '1 field needs fixing' : `${String(count)} fields need fixing`;
}
