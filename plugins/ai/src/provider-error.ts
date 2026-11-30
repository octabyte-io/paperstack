// How an ask of the AI provider fails: each problem, in AI's own words, and what to do about it
// (its kind). The job tries again later, fails the item at once, or fails it with "Check AI
// settings" by its kind; Test connection answers one plain line per problem.
/**
 * What to do about a failed ask: try it again later (the provider is busy or away), fix the
 * settings (no try helps until someone does), or give up on this document only.
 */
export type ProviderErrorKind = 'tryAgainLater' | 'fixSettings' | 'documentOnly';

/** Each way an ask fails, and its kind. */
const kinds = {
  /** Too many asks (429): the provider's rate limit. */
  busy: 'tryAgainLater',
  /** The server failed (5xx, 529 overloaded). */
  serverError: 'tryAgainLater',
  /** No connection to the address. */
  unreachable: 'tryAgainLater',
  /** No answer before the signal fired. */
  timedOut: 'tryAgainLater',
  /** An answer that isn't JSON fitting the schema. */
  answerNotMatching: 'tryAgainLater',
  /** No key saved where the provider needs one. */
  noKey: 'fixSettings',
  /** The key refused (401, 403). */
  keyRefused: 'fixSettings',
  /** The account is out of credit, such as OpenAI's `insufficient_quota`. */
  outOfCredit: 'fixSettings',
  /** The model isn't on the server. */
  unknownModel: 'fixSettings',
  /** Nothing answers at the address (a 404 not about the model). */
  wrongAddress: 'fixSettings',
  /** The server or model can't give schema-checked answers. */
  noCheckedAnswers: 'fixSettings',
  /** The server refused this text (400, 413), too long for the model, say. */
  documentRefused: 'documentOnly',
  /** The AI refused to answer. */
  aiRefused: 'documentOnly',
  /** The answer was cut short at the model's output limit. */
  answerCutShort: 'documentOnly',
} as const satisfies Record<string, ProviderErrorKind>;

/**
 * How many tries a run gets to ask the provider: one per try PaperStack gives a job item (ADR
 * 0075). An ask that failed to `tryAgainLater` is tried again while tries are left.
 */
export const triesInAll = 5;

/** Each way an ask fails. */
export type ProviderProblem = keyof typeof kinds;

/** What to do about `problem`. */
export const kindOf = (problem: ProviderProblem): ProviderErrorKind => kinds[problem];

/**
 * A failed ask, in AI's own words: its message names the problem and never quotes the provider.
 * The provider's own words for an error answer, the key put out of sight, ride apart as
 * `providerText`: only the job run's failed item shows them (to Owners and Admins, on the plugin's
 * jobs page), never the AI section, the Connection box or a log line.
 */
export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly providerText: string | undefined;

  constructor(
    readonly problem: ProviderProblem,
    { providerText }: { readonly providerText?: string } = {},
  ) {
    super(`The AI provider failed: ${problem}.`);
    this.name = 'ProviderError';
    this.kind = kindOf(problem);
    this.providerText = providerText;
  }
}
