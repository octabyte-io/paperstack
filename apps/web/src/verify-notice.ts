import { Problem, rateLimitedText } from './form-problem';

/**
 * Where the "Send verify email" button is this visit: not pressed yet, waiting for the api, or what
 * the api's last answer said (`verified` when it said the email is already verified;
 * `rateLimited`, the shared "Too many requests" message, when the flood limit refused the send).
 */
export type SendStep =
  | 'ready'
  | 'sending'
  | 'sent'
  | 'not-set-up'
  | 'failed'
  | 'too-many'
  | 'verified'
  | { rateLimited: string };

/**
 * What the notice's one button does: send the email (again), or go set up email first. A `strong`
 * button stands out (the first send); a `plain` one doesn't ("Send again").
 */
export type NoticeAction =
  | {
      kind: 'send';
      label: 'Send verify email' | 'Send again';
      busy: boolean;
      emphasis: 'strong' | 'plain';
    }
  | { kind: 'set-up'; label: 'Set up email'; href: typeof emailSettings };

/** How the notice reads: a job to do (amber), a note (blue) or a send that went wrong (red). */
export type NoticeTone = 'warning' | 'info' | 'danger';

/** What the verify notice shows: where it appears, its words and its button. */
export interface VerifyNoticeView {
  /** The strip under the top bar (put off with "Remind me later"). */
  strip: boolean;
  /** The amber dot on the avatar. */
  dot: boolean;
  /** The box at the top of the avatar menu. */
  menuBox: boolean;
  tone: NoticeTone;
  title: string;
  message: string;
  action: NoticeAction;
}

/** Where the Settings page for email is, which must be set up before a verify link can be sent. */
const emailSettings = '/settings/email';

/** The first send's button, which stands out. */
const send = (busy = false) =>
  ({ kind: 'send', label: 'Send verify email', busy, emphasis: 'strong' }) as const;

/** The words and button for each step but `verified`, which shows nothing. */
function wordsFor(step: Exclude<SendStep, 'verified'>, email: string) {
  if (typeof step === 'object')
    return {
      tone: 'danger',
      title: "Couldn't send the email",
      message: step.rateLimited,
      action: send(),
    } as const;
  switch (step) {
    case 'ready':
    case 'sending':
      return {
        tone: 'warning',
        title: 'Verify your email address',
        message: `We'll send a link to ${email}, so password reset emails can reach you.`,
        action: send(step === 'sending'),
      } as const;
    case 'sent':
      return {
        tone: 'info',
        title: 'Check your inbox',
        message: `We sent a verify link to ${email}. It works once and expires in 3 days.`,
        action: { kind: 'send', label: 'Send again', busy: false, emphasis: 'plain' },
      } as const;
    case 'not-set-up':
      return {
        tone: 'warning',
        title: "Email isn't set up yet",
        message: "PaperStack can't send your verify link until email is set up.",
        action: { kind: 'set-up', label: 'Set up email', href: emailSettings },
      } as const;
    case 'failed':
      return {
        tone: 'danger',
        title: "Couldn't send the email",
        message: 'Try again later.',
        action: send(),
      } as const;
    case 'too-many':
      return {
        tone: 'danger',
        title: 'Too many verify emails sent',
        message: 'Try again in a few minutes.',
        action: send(),
      } as const;
  }
}

/**
 * Turns the api's answer to `POST /api/v1/me/email-verification` (`status` is `undefined` when it
 * couldn't be reached; `body` is the problem, if any) into the button's next step. Anything
 * unexpected reads as a failed send.
 */
export function stepAfterSend(status: number | undefined, body: unknown): SendStep {
  if (status === 204) return 'sent';
  const rateLimited = rateLimitedText(body);
  if (rateLimited !== undefined) return { rateLimited };
  if (status === 429) return 'too-many';
  const code = Problem.safeParse(body).data?.code;
  if (status === 409 && code === 'email_not_set_up') return 'not-set-up';
  if (status === 409 && code === 'already_verified') return 'verified';
  return 'failed';
}

/**
 * What the verify notice shows to the signed-in user, or `undefined` when they are verified (as
 * the signed-in data says, or the api said on a send). `stripPutOff` hides only the strip ("Remind
 * me later"); the dot and the menu box stay until the email is verified.
 */
export function verifyNotice({
  emailVerified,
  email,
  step,
  stripPutOff = false,
}: {
  emailVerified: boolean;
  email: string;
  step: SendStep;
  stripPutOff?: boolean;
}): VerifyNoticeView | undefined {
  if (emailVerified || step === 'verified') return undefined;
  return { strip: !stripPutOff, dot: true, menuBox: true, ...wordsFor(step, email) };
}

/** The part of browser storage (`localStorage`) "Remind me later" uses. */
export interface NoticeStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

/** How long "Remind me later" hides the strip. */
const putOffMs = 3 * 24 * 60 * 60 * 1000;

/** Where this browser keeps when the strip may show again for `userId`. */
const remindKey = (userId: string) => `paperstack.verifyNotice.remindAfter.${userId}`;

/**
 * "Remind me later": hides the strip for `userId` in this browser for 3 days from `now`. Storage
 * is reached through `storage`, since even reaching it can fail (blocked site data); a failure
 * changes nothing.
 */
export function remindLater(storage: () => NoticeStorage, userId: string, now: Date): void {
  try {
    storage().setItem(remindKey(userId), new Date(now.getTime() + putOffMs).toISOString());
  } catch {
    // Storage is blocked or full: the strip simply keeps showing.
  }
}

/**
 * Whether "Remind me later" still hides the strip for `userId` at `now`. Anything unreadable, or a
 * storage that fails, means no: the strip shows.
 */
export function stripPutOff(storage: () => NoticeStorage, userId: string, now: Date): boolean {
  try {
    const until = Date.parse(storage().getItem(remindKey(userId)) ?? '');
    return Number.isFinite(until) && now.getTime() < until;
  } catch {
    return false;
  }
}
