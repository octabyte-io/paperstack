/**
 * Who an email to a user goes to: their email as they typed it, and their organization's name.
 * The log names them by `userId` only (ADR 0130).
 */
export interface Recipient {
  userId: string;
  email: string;
  organizationName: string;
}

/** An email as the brake counts it: trimmed and lower-cased, as sign-in matches it. */
export const normalizedEmail = (email: string) => email.trim().toLowerCase();

/**
 * How a log line names whoever an email address belongs to (ADR 0130): `user <id>`, or
 * `an unknown address` when no user has it. Never the address itself.
 */
export const namedInLog = (userId: string | undefined) =>
  userId === undefined ? 'an unknown address' : `user ${userId}`;
