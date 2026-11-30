import { readFileSync } from 'node:fs';
import { z } from 'zod';

/** Shipped with the api and read from disk, so the check works on an air-gapped install. */
const blocklistFile = new URL('../../blocklist/common-passwords.txt', import.meta.url);

let blocklist: ReadonlySet<string> | undefined;

/** The common passwords, lowercase, read once on first use. */
function commonPasswords(): ReadonlySet<string> {
  blocklist ??= new Set(readFileSync(blocklistFile, 'utf8').split('\n').filter(Boolean));
  return blocklist;
}

/**
 * The password rulebook: the one place every password a user chooses is checked (setup today,
 * password reset later; add `passwordUnlike` for the rules that compare with other fields).
 * NFKC-normalized first and never trimmed; any character allowed; 12 to 128 characters, counted
 * in code points; no composition rules; not a common password. The parsed value is the normalized
 * password, which is what gets hashed, so sign-in must NFKC-normalize what it verifies too.
 * Api only: the blocklist is never shipped to the browser.
 */
export const Password = z
  .string()
  .normalize('NFKC')
  .min(12)
  .max(128)
  .refine((password) => !commonPasswords().has(password.toLowerCase()), {
    message: 'Too common. Choose something harder to guess.',
  });

/** The other fields of a form, each with the words that name it in a message. */
type OtherFields<Form> = Partial<Record<Exclude<keyof Form, 'password'>, string>>;

/**
 * Adds the rule that the form's `password` must not equal, ignoring case, any of the given fields
 * (say the email or the organization name). Reported on `password`, next to any other bad field.
 */
export function passwordUnlike<Form extends z.ZodType<{ password: string }>>(
  form: Form,
  fields: OtherFields<z.output<Form>>,
): Form {
  let checked = form;
  for (const [field, name] of Object.entries(fields) as [keyof z.output<Form>, string][]) {
    checked = checked.refine((input) => !sameIgnoringCase(input.password, input[field]), {
      path: ['password'],
      message: unlikeMessage(name),
      // Runs even when other fields are bad, but only once both values are themselves valid.
      when: ({ value, issues }) =>
        isRecord(value) &&
        typeof value[field] === 'string' &&
        !issues.some(({ path }) => path?.[0] === 'password' || path?.[0] === field),
    });
  }
  return checked;
}

const unlikeMessage = (name: string) => `Must not be the same as the ${name}.`;

/**
 * The same rule as {@link passwordUnlike}, for a value the form doesn't carry (say an invite's
 * email, read from the database): the message for `password`, or `undefined` when it is unlike.
 */
export function passwordLike(password: string, other: string, name: string): string | undefined {
  return sameIgnoringCase(password, other) ? unlikeMessage(name) : undefined;
}

function sameIgnoringCase(password: string, other: unknown): boolean {
  return (
    typeof other === 'string' && password.toLowerCase() === other.normalize('NFKC').toLowerCase()
  );
}

function isRecord(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null;
}
