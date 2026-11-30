import type { paths } from '@/lib/api/schema.gen';
import { type Banner, Problem, tryAgainIn, troubleBanner } from './form-problem';
import { signInFlags } from './sign-in-address';

/** What `POST /api/v1/session` takes, from the api's generated types. */
export type SignInBody =
  paths['/api/v1/session']['post']['requestBody']['content']['application/json'];

type SignInField = keyof SignInBody;

/** Web's own message for each field the api says is missing or not valid. */
const fieldMessages: Record<SignInField, string> = {
  email: 'Enter your email.',
  password: 'Enter your password.',
};

/** What the sign-in form shows after a failed attempt. */
export interface SignInFormState {
  fieldErrors: Partial<Record<SignInField, string>>;
  banner?: Banner;
  /** Empty the password box (it was wrong, or must be typed again later). */
  clearPassword: boolean;
}

/** The server had a problem, didn't answer, or refused too many requests (`body`, its answer). */
const serverTrouble = (body?: unknown): SignInFormState => ({
  fieldErrors: {},
  banner: troubleBanner("Sign-in didn't work", body),
  clearPassword: false,
});

function paused(retryAfter: string | null): SignInFormState {
  return {
    fieldErrors: {},
    banner: {
      tone: 'warning',
      title: 'Too many tries',
      text: `Sign-in for this email is paused. ${tryAgainIn(retryAfter)}`,
    },
    clearPassword: true,
  };
}

/**
 * Turns the body of a failed `POST /api/v1/session` (`undefined` when the api didn't answer) and its
 * `Retry-After` header into what the form shows. Problems are told apart by their stable `code`;
 * web writes its own wording, and anything unexpected gets a generic message.
 */
export function signInProblemToFormState(
  body: unknown,
  retryAfter: string | null,
): SignInFormState {
  const parsed = Problem.safeParse(body);
  if (!parsed.success) return serverTrouble();
  const { code, errors = [] } = parsed.data;
  switch (code) {
    case 'validation_failed': {
      const fieldErrors: SignInFormState['fieldErrors'] = {};
      for (const { field } of errors) {
        if (Object.hasOwn(fieldMessages, field)) {
          const known = field as SignInField;
          fieldErrors[known] = fieldMessages[known];
        }
      }
      return { fieldErrors, clearPassword: false };
    }
    case 'invalid_credentials':
      return {
        fieldErrors: {},
        banner: {
          tone: 'danger',
          title: 'Email or password is wrong',
          text: 'Check both and try again.',
        },
        clearPassword: true,
      };
    case 'membership_deactivated':
      return {
        fieldErrors: {},
        banner: {
          tone: 'danger',
          title: "You've been deactivated on this team",
          text: 'Ask the owner or an admin.',
        },
        clearPassword: true,
      };
    case 'too_many_attempts':
      return paused(retryAfter);
    default:
      return serverTrouble(body);
  }
}

/** The sign-in page's query, as Next.js hands it to the page. */
export type SignInQuery = Record<string, string | string[] | undefined>;

/**
 * The banner for how the person arrived at the sign-in page (from setup, an invite for someone
 * already on the team, a password reset, signing out, a session ending).
 */
export function arrivalBanner(query: SignInQuery): Banner | undefined {
  if (query[signInFlags.passwordChanged] !== undefined) {
    return { tone: 'success', title: 'Password changed', text: 'Sign in with your new password.' };
  }
  if (query[signInFlags.alreadyOnTeam] !== undefined) {
    return {
      tone: 'info',
      title: "You're already on the team",
      text: 'Sign in with your password.',
    };
  }
  if (query[signInFlags.email] !== undefined) {
    return {
      tone: 'success',
      title: 'Setup is done',
      text: 'Sign in with the password you just chose.',
    };
  }
  if (query[signInFlags.signedOut] !== undefined)
    return { tone: 'info', title: "You're signed out" };
  if (query[signInFlags.expired] !== undefined) {
    return {
      tone: 'info',
      title: 'Your session ended',
      text: 'Sign in again to pick up where you left off.',
    };
  }
  return undefined;
}
