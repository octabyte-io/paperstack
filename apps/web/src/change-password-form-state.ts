import { type Banner, Problem, tryAgainIn } from './form-problem';
import { passwordNotChanged } from './password-checklist';

/** The change-password form's fields, as the api names them. */
type ChangePasswordField = 'currentPassword' | 'newPassword';

/** What the change-password form shows after a failed change. */
export interface ChangePasswordFormState {
  fieldErrors: Partial<Record<ChangePasswordField, string>>;
  banner?: Banner;
}

const fields: readonly string[] = [
  'currentPassword',
  'newPassword',
] satisfies ChangePasswordField[];

const isField = (field: string): field is ChangePasswordField => fields.includes(field);

/** The server had a problem, didn't answer, or refused too many requests (`body`, its answer). */
const trouble = (body?: unknown): ChangePasswordFormState => ({
  fieldErrors: {},
  banner: passwordNotChanged(body),
});

/**
 * Turns the body of a failed `PUT /api/v1/me/password` (`undefined` when the api didn't answer) and
 * its `Retry-After` header into what the form shows. Messages under the fields are the api's own;
 * a pause says the user stays signed in, since only the change is paused.
 */
export function changePasswordProblemToFormState(
  body: unknown,
  retryAfter: string | null,
): ChangePasswordFormState {
  const parsed = Problem.safeParse(body);
  if (!parsed.success) return trouble();
  const { code, errors = [] } = parsed.data;
  switch (code) {
    case 'wrong_current_password':
      return { fieldErrors: { currentPassword: 'Your current password is incorrect.' } };
    case 'validation_failed': {
      const known = errors.filter(({ field }) => isField(field));
      if (known.length === 0 || known.length < errors.length) return trouble();
      return {
        fieldErrors: Object.fromEntries(known.map(({ field, message }) => [field, message])),
      };
    }
    case 'too_many_attempts':
      return {
        fieldErrors: {},
        banner: {
          tone: 'warning',
          title: 'Too many wrong passwords',
          text: `${tryAgainIn(retryAfter)} You stay signed in.`,
        },
      };
    default:
      return trouble(body);
  }
}
