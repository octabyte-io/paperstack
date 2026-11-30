import { type CalendarDay } from '@paperstack/ui/components/calendar';
import { type Expiry, type ExpiryChoice, expiryOf, type Scope } from './access-tokens';
import { type Banner, Problem, troubleBanner, tryAgainIn } from './form-problem';

/** The Make token form's fields that can show a problem. */
type MakeTokenField = 'name' | 'scopes' | 'expiry' | 'currentPassword';

/** What the Make token form shows after a refused attempt. */
export interface MakeTokenFormState {
  fieldErrors: Partial<Record<MakeTokenField, string>>;
  banner?: Banner;
}

/** Longest a token's name may be, as the api allows. */
const nameMaxLength = 100;

/** What the form holds when Make token is pressed. */
interface MakeTokenInput {
  name: string;
  scopes: readonly Scope[];
  expiry: ExpiryChoice;
  customDay: CalendarDay | null;
  currentPassword: string;
}

/** What goes to `POST /api/v1/access-tokens`. */
export interface MakeTokenBody {
  name: string;
  scopes: Scope[];
  expiry: Expiry;
  currentPassword: string;
}

/**
 * The body to send for `input` at `now`, or what to fix first: an empty or over-long name (after
 * trimming), no scope, a custom date that isn't picked or is out of reach, or no password.
 */
export function makeTokenBody(
  input: MakeTokenInput,
  now: Date,
): { body: MakeTokenBody } | MakeTokenFormState {
  const fieldErrors: MakeTokenFormState['fieldErrors'] = {};
  const name = input.name.trim();
  if (name === '') fieldErrors.name = "Name can't be empty.";
  else if (Array.from(name).length > nameMaxLength)
    fieldErrors.name = 'Use at most 100 characters.';
  if (input.scopes.length === 0) fieldErrors.scopes = 'Pick at least one scope.';
  const expiry = expiryOf(input.expiry, input.customDay, now);
  if ('problem' in expiry) fieldErrors.expiry = expiry.problem;
  if (input.currentPassword === '') fieldErrors.currentPassword = 'Type your current password.';
  if ('problem' in expiry || Object.keys(fieldErrors).length > 0) return { fieldErrors };
  return {
    body: {
      name,
      scopes: [...input.scopes],
      expiry: expiry.expiry,
      currentPassword: input.currentPassword,
    },
  };
}

/** Where each field the api names shows its problem. */
const apiFields: Record<string, MakeTokenField> = {
  name: 'name',
  scopes: 'scopes',
  expiry: 'expiry',
  'expiry.until': 'expiry',
  'expiry.days': 'expiry',
  currentPassword: 'currentPassword',
};

const notMade = (body?: unknown): MakeTokenFormState => ({
  fieldErrors: {},
  banner: troubleBanner('The token was not made', body),
});

/**
 * Turns the body of a refused `POST /api/v1/access-tokens` (`undefined` when the api didn't answer)
 * and its `Retry-After` header into what the form shows: a taken name and a wrong password on their
 * fields, the limit of working tokens and a pause on wrong passwords across the top.
 */
export function makeTokenProblemToFormState(
  body: unknown,
  retryAfter: string | null,
): MakeTokenFormState {
  const parsed = Problem.safeParse(body);
  if (!parsed.success) return notMade();
  const { code, detail, errors = [] } = parsed.data;
  switch (code) {
    case 'access_token_name_taken':
      return { fieldErrors: { name: 'You already have a token named this.' } };
    case 'access_token_limit_reached':
      return {
        fieldErrors: {},
        banner: { title: 'You have too many access tokens', text: detail },
      };
    case 'wrong_current_password':
      return { fieldErrors: { currentPassword: 'Your current password is incorrect.' } };
    case 'too_many_attempts':
      return {
        fieldErrors: {},
        banner: {
          tone: 'warning',
          title: 'Too many wrong passwords',
          text: `${tryAgainIn(retryAfter)} You stay signed in.`,
        },
      };
    case 'validation_failed': {
      const known = errors.flatMap(({ field, message }) => {
        const shown = apiFields[field];
        return shown ? [[shown, message] as const] : [];
      });
      if (known.length === 0 || known.length < errors.length) return notMade(body);
      return { fieldErrors: Object.fromEntries(known) };
    }
    default:
      return notMade(body);
  }
}
