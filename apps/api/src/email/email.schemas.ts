import { z } from 'zod';

const EmailOff = z.object({ setUp: z.literal(false) });

const EmailOn = z.object({
  setUp: z.literal(true),
  /** The email settings the api read at boot; never the password. */
  settings: z.object({
    host: z.string(),
    security: z.enum(['starttls', 'tls', 'none']),
    port: z.number().int(),
    /** Whether the port is the usual one for the security mode rather than `SMTP_PORT`. */
    portIsDefault: z.boolean(),
    username: z.string().nullable(),
    passwordSet: z.boolean(),
    /** The sender name: always the organization's name. */
    fromName: z.string(),
    fromAddress: z.string(),
    tlsSkipVerify: z.boolean(),
    publicUrl: z.string(),
  }),
});

/** Whether email is set up and, when it is, the settings in use. */
export const EmailState = z.discriminatedUnion('setUp', [EmailOff, EmailOn]);
export type EmailState = z.infer<typeof EmailState>;

/** Where to send a test email. */
export const TestEmailInput = z.strictObject({
  to: z.string().trim().pipe(z.email().max(254)),
});
export type TestEmailInput = z.infer<typeof TestEmailInput>;

export const TestEmailResult = z.object({ to: z.string() });
export type TestEmailResult = z.infer<typeof TestEmailResult>;
