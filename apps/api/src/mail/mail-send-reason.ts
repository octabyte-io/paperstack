/** Why a send failed, in plain words a screen can explain; never the raw error. */
export const mailSendReasons = [
  'credentials_rejected',
  'unreachable',
  'timed_out',
  'security_mismatch',
  'refused',
  'other',
] as const;
export type MailSendReason = (typeof mailSendReasons)[number];
