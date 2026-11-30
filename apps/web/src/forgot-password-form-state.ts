import { type Banner, Problem, troubleBanner } from './form-problem';

/** What the forgot-password card shows after asking for a reset link. */
export type ForgotPasswordOutcome =
  /** The request was taken: "Check your email", whether or not a user has the email. */
  | { kind: 'sent' }
  /** The server can't send email: "Email isn't set up here", with the server command. */
  | { kind: 'email-not-set-up' }
  /** Back to the form, with what to fix. */
  | { kind: 'form'; fieldErrors: { email?: string }; banner?: Banner };

/** The server had a problem, didn't answer, or refused too many requests (`body`, its answer). */
const serverTrouble = (body?: unknown): ForgotPasswordOutcome => ({
  kind: 'form',
  fieldErrors: {},
  banner: troubleBanner("The reset link couldn't be sent", body),
});

/**
 * Turns the api's answer to `POST /api/v1/password-resets` (its status, `undefined` when it didn't
 * answer, and body) into what the card shows. Problems are told apart by their stable `code`; web
 * writes its own wording, and anything unexpected gets a generic message.
 */
export function forgotPasswordAnswer(
  status: number | undefined,
  body: unknown,
): ForgotPasswordOutcome {
  if (status === 202) return { kind: 'sent' };
  const parsed = Problem.safeParse(body);
  if (!parsed.success) return serverTrouble();
  const { code, errors = [] } = parsed.data;
  switch (code) {
    case 'email_not_set_up':
      return { kind: 'email-not-set-up' };
    case 'too_many_attempts':
      return {
        kind: 'form',
        fieldErrors: {},
        banner: {
          tone: 'warning',
          title: 'Too many reset requests',
          text: 'Try again in a few minutes.',
        },
      };
    case 'validation_failed':
      return {
        kind: 'form',
        fieldErrors: errors.some(({ field }) => field === 'email')
          ? { email: 'Enter your email address, like jane@acme.com.' }
          : {},
      };
    default:
      return serverTrouble(body);
  }
}
