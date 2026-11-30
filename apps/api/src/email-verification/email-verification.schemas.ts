import { z } from 'zod';

/**
 * Using a verify link: the token is what follows `#` in the link, and goes in the body. Any string
 * is looked up, so a malformed token is a dead link rather than a `400`.
 */
export const ConfirmVerifyLinkInput = z.strictObject({ token: z.string() });

export type ConfirmVerifyLinkInput = z.infer<typeof ConfirmVerifyLinkInput>;
