import { z } from 'zod';
import { Password, passwordUnlike } from '../passwords/password-rules.js';

/** A person's or organization's name: trimmed, 1 to 100 characters. */
export const Name = z.string().trim().min(1).max(100);

export const SetupState = z.object({ done: z.boolean() });
export type SetupState = z.infer<typeof SetupState>;

/** The organization and its owner, as both ways of finishing setup take them. */
const setupFields = {
  organizationName: Name,
  ownerName: Name,
  /** Stored as typed after trimming; unique ignoring case. */
  email: z.string().trim().pipe(z.email().max(254)),
  password: Password,
};

/** The fields the password must not be the same as, each with its name in the message. */
const passwordUnlikeFields = { email: 'email', organizationName: 'organization name' } as const;

/** What finishing setup takes: the organization, its owner, and the setup code from the api log. */
export const FinishSetupInput = passwordUnlike(
  z.strictObject({ ...setupFields, setupCode: z.string().min(1).max(100) }),
  passwordUnlikeFields,
);

/**
 * What finishing setup from the server takes (`paperstack setup`, through the local-only door):
 * the same, without the setup code, since a shell in the api's container is proof enough.
 */
export const ServerSetupInput = passwordUnlike(z.strictObject(setupFields), passwordUnlikeFields);

export const FinishSetupResult = z.object({
  organization: z.object({ id: z.uuid(), name: z.string(), slug: z.string() }),
  owner: z.object({ id: z.uuid(), name: z.string(), email: z.string() }),
});

export type FinishSetupInput = z.infer<typeof FinishSetupInput>;
export type ServerSetupInput = z.infer<typeof ServerSetupInput>;
export type FinishSetupResult = z.infer<typeof FinishSetupResult>;
