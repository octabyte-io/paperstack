import { z } from 'zod';
import { Password } from '../passwords/password-rules.js';

/**
 * Changing your own password while signed in. The new one follows the password rulebook and must
 * differ from the current one; it must not be your email either, checked once you are looked up.
 */
export const ChangePasswordInput = z
  .strictObject({
    // Like sign-in, only presence and an absurd length: the current one may predate the rulebook.
    currentPassword: z.string().min(1).max(1024),
    newPassword: Password,
  })
  .refine((input) => input.newPassword !== input.currentPassword.normalize('NFKC'), {
    path: ['newPassword'],
    message: 'Must be different from your current password.',
    // Only compared once both are themselves valid.
    when: ({ issues }) => issues.length === 0,
  });

export type ChangePasswordInput = z.infer<typeof ChangePasswordInput>;
