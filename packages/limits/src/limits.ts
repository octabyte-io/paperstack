// The page sizes and limits a plugin can run into, in one place: the api keeps to them, and the
// plugin SDK's test environment copies them from here (see the ADRs on the test environment and on
// the test utilities bundling PaperStack's private rules). Rules a plugin can't meet (timings, rate
// limits) stay in the api; rules the SDK already holds (scopes, manifest rules) stay in the SDK.

/** How many rows a page of any list holds: `limit` when asked, else the default, never more than the largest. */
export const pageSize = {
  default: 50,
  largest: 100,
} as const;

/** The longest tag name, in characters (code points); a longer one is `400 validation_failed`. */
export const tagNameMaxLength = 50;

/** The longest folder name, in characters (code points); a longer one is `400 validation_failed`. */
export const folderNameMaxLength = 255;

/** Most tags one document may carry; past it, `409 too_many_tags`. */
export const documentTagsMax = 50;

/** The longest field name, in characters (code points); a longer one is `400 validation_failed`. */
export const fieldNameMaxLength = 50;

/** The longest option name, in characters (code points); a longer one is `400 validation_failed`. */
export const optionNameMaxLength = 50;

/** The longest text value, in characters (code points); a longer one is `400 validation_failed`. */
export const textValueMaxLength = 255;

/** The largest number value, as plain decimal text; the smallest is its negative. */
export const numberValueMax = '99999999999.9999';

/** The most tags and field conditions together one documents list may filter by. */
export const filterPartsMax = 10;

/** Most fields one organization may have; past it, `409 too_many_fields`. */
export const organizationFieldsMax = 100;

/** Most options one field may have; past it, `409 too_many_options`. */
export const fieldOptionsMax = 200;

/** How many levels deep folders may nest (a folder at the top is level 1); past it, `409 folder_too_deep`. */
export const folderDepthMax = 20;

/** The limits a plugin meets starting its own job runs with `ctx.jobs.start` (ADR 0075, ADR 0080). */
export const jobStartLimits = {
  /** The longest dedupe key a start may give, in characters (at least 1). */
  longestKey: 200,
  /** The most a job's input may take as JSON text, in bytes. */
  mostInputBytes: 64 * 1024,
  /**
   * The most runs of one plugin waiting or running in one organization at once; past it a start
   * is refused. A start answering a live run by its dedupe key never counts.
   */
  mostLiveRuns: 1000,
} as const;

/** The limits a plugin call meets (ADR 0086): its input, its answer, and how many run at once. */
export const pluginCallLimits = {
  /** The most a call's input may take as JSON text, in bytes. */
  mostInputBytes: 64 * 1024,
  /** The most a call's answer may take as JSON text, in bytes; a bigger one fails the call. */
  mostAnswerBytes: 64 * 1024,
  /** The most calls of one plugin running at once; past it, `429 plugin_too_many_calls`. */
  mostAtOnce: 20,
} as const;

/** The limits a plugin list action meets (ADR 0110). */
export const listActionLimits = {
  /** The most documents one start may run on; past it the start is refused. */
  mostDocuments: 1000,
} as const;

/** The limits of the message bridge between a plugin's screen and PaperStack's page (ADR 0106). */
export const bridgeLimits = {
  /** The most a request the screen sends (a `call`'s input, an `api` request's body) takes, in bytes. */
  mostRequestBytes: 64 * 1024,
  /** The most `call` and `api` requests of one screen waiting at once; one more fails as too busy. */
  mostWaiting: 20,
} as const;

/** How a plugin's job runs are worked (ADR 0080). */
export const jobRunLimits = {
  /** How many times an item, or a run's listing step, is tried before it fails for good. */
  triesInAll: 5,
  /** The wait before the second try, doubling before each try after it (see {@link retryWaitMs}). */
  firstRetryMs: 30_000,
  /**
   * The most items one run may hold: more from its listing step fails the run, and an item step's
   * `ctx.items.add` past it throws.
   */
  mostItems: 100_000,
} as const;

/** How an event is delivered to a handler, a plugin's included. */
export const eventRetries = {
  /** How many tries a handler gets on an event in all. */
  triesInAll: 5,
  /** The wait before the second try, doubling before each try after it (see {@link retryWaitMs}). */
  firstRetryMs: 30_000,
} as const;

/** The wait before the next try after `failedTries` (1 or more) failed ones: the first wait, doubling. */
export const retryWaitMs = (firstRetryMs: number, failedTries: number): number =>
  firstRetryMs * 2 ** (failedTries - 1);

/** The limits of a version's words: its file text, and the text plugins hand in for it (ADR 0027, ADR 0116). */
export const versionTextLimits = {
  /** The most characters of a version's file text, or of one plugin's text for it, kept; more is cut. */
  mostCharacters: 1_000_000,
  /** The most a plugin's text hand-in may send as its body, in bytes; past it, `413 text_too_large`. */
  mostHandInBytes: 8 * 1024 * 1024,
} as const;

/** `bytes` as whole megabytes (of 1024 × 1024 bytes) the way people read them, such as "8 MB". */
export const megabytes = (bytes: number): string => `${String(bytes / (1024 * 1024))} MB`;
