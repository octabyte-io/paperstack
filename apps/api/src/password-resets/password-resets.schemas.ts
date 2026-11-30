import { z } from 'zod';
import { Password } from '../passwords/password-rules.js';

/** Asking for a reset link: the email to send it to, matched ignoring case. */
export const RequestResetLinkInput = z.strictObject({
  email: z.string().trim().pipe(z.email().max(254)),
});

export type RequestResetLinkInput = z.infer<typeof RequestResetLinkInput>;

/** A reset link's token: what follows `#` in the link. */
const Token = z.string().min(1).max(100);

/** Looking up a reset link. The token goes in the body, never the address. */
export const LookUpResetLinkInput = z.strictObject({ token: Token });

export type LookUpResetLinkInput = z.infer<typeof LookUpResetLinkInput>;

/** What the set-new-password page shows: whose password the link resets. */
export const ResetLinkLookup = z
  .object({
    /** The user's email, as they typed it at setup or invite. */
    email: z.string(),
  })
  .meta({ id: 'ResetLinkLookup' });

export type ResetLinkLookup = z.infer<typeof ResetLinkLookup>;

/** Choosing a new password with a reset link. */
export const CompleteResetInput = z.strictObject({
  token: Token,
  /** Must also not be the user's email, checked once the link is found. */
  password: Password,
});

export type CompleteResetInput = z.infer<typeof CompleteResetInput>;
