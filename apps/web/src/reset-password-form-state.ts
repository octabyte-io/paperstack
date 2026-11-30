import { type Banner, Problem, troubleBanner, tryAgainIn } from './form-problem';
import { passwordNotChanged } from './password-checklist';

const tooManyTries = (retryAfter: string | null): Banner => ({
  tone: 'warning',
  title: 'Too many tries',
  text: tryAgainIn(retryAfter),
});

/** What looking up the reset link found. */
export type ResetLookupOutcome =
  { kind: 'found'; email: string } | { kind: 'dead' } | { kind: 'trouble'; banner: Banner };

/**
 * Turns the body of a failed `POST /api/v1/password-resets/lookup` (`undefined` when the api didn't
 * answer) and its `Retry-After` header into what the page shows.
 */
export function resetLookupProblemToOutcome(
  body: unknown,
  retryAfter: string | null,
): ResetLookupOutcome {
  const code = Problem.safeParse(body).data?.code;
  if (code === 'reset_link_dead') return { kind: 'dead' };
  if (code === 'too_many_attempts') return { kind: 'trouble', banner: tooManyTries(retryAfter) };
  return { kind: 'trouble', banner: troubleBanner("The reset link couldn't be checked", body) };
}

/** What the set-new-password form leads to after a failed save. */
export type ResetFormState =
  { kind: 'fix'; fieldErrors: { password?: string }; banner?: Banner } | { kind: 'dead' };

/** The server had a problem, didn't answer, or refused too many requests (`body`, its answer). */
const saveTrouble = (body?: unknown): ResetFormState => ({
  kind: 'fix',
  fieldErrors: {},
  banner: passwordNotChanged(body),
});

/**
 * Turns the body of a failed `POST /api/v1/password-resets/complete` (`undefined` when the api
 * didn't answer) and its `Retry-After` header into what the form shows. The password's message is
 * the api's own (the rules are worded there); a link that died meanwhile ends the form.
 */
export function resetProblemToFormState(body: unknown, retryAfter: string | null): ResetFormState {
  const parsed = Problem.safeParse(body);
  if (!parsed.success) return saveTrouble();
  const { code, errors = [] } = parsed.data;
  switch (code) {
    case 'validation_failed': {
      if (errors.some(({ field }) => field === 'token')) return { kind: 'dead' };
      const password = errors.find(({ field }) => field === 'password')?.message;
      return password === undefined ? saveTrouble() : { kind: 'fix', fieldErrors: { password } };
    }
    case 'reset_link_dead':
      return { kind: 'dead' };
    case 'too_many_attempts':
      return { kind: 'fix', fieldErrors: {}, banner: tooManyTries(retryAfter) };
    default:
      return saveTrouble(body);
  }
}
