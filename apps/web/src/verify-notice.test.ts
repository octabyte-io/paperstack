import { describe, expect, it } from 'vitest';
import {
  type NoticeStorage,
  remindLater,
  type SendStep,
  stepAfterSend,
  stripPutOff,
  verifyNotice,
} from './verify-notice';

const email = 'jane@acme.com';

const problem = (status: number, code: string) => ({
  type: 'about:blank',
  title: 'Problem',
  status,
  detail: 'Something the api said.',
  code,
});

/** The notice for an unverified user after `step`, with the strip not put off. */
const unverifiedAt = (step: SendStep) => verifyNotice({ emailVerified: false, email, step });

describe('the verify notice for an unverified user', () => {
  it('shows the strip, the avatar dot and the menu box with a send button', () => {
    expect(unverifiedAt('ready')).toEqual({
      strip: true,
      dot: true,
      menuBox: true,
      tone: 'warning',
      title: 'Verify your email address',
      message: "We'll send a link to jane@acme.com, so password reset emails can reach you.",
      action: { kind: 'send', label: 'Send verify email', busy: false, emphasis: 'strong' },
    });
  });

  it('shows a busy button while sending', () => {
    expect(unverifiedAt('sending')?.action).toEqual({
      kind: 'send',
      label: 'Send verify email',
      busy: true,
      emphasis: 'strong',
    });
  });

  it('says to check the inbox, with a plain "Send again", once the api sent the email', () => {
    const step = stepAfterSend(204, undefined);

    expect(unverifiedAt(step)).toMatchObject({
      strip: true,
      dot: true,
      menuBox: true,
      title: 'Check your inbox',
      message: 'We sent a verify link to jane@acme.com. It works once and expires in 3 days.',
      action: { kind: 'send', label: 'Send again', busy: false, emphasis: 'plain' },
    });
  });

  it('offers "Set up email" and no send button when email is not set up', () => {
    const step = stepAfterSend(409, problem(409, 'email_not_set_up'));

    expect(unverifiedAt(step)).toMatchObject({
      title: "Email isn't set up yet",
      message: "PaperStack can't send your verify link until email is set up.",
      action: { kind: 'set-up', label: 'Set up email', href: '/settings/email' },
    });
  });

  it('says the email could not be sent when the api could not send it', () => {
    const step = stepAfterSend(502, problem(502, 'email_send_failed'));

    expect(unverifiedAt(step)).toMatchObject({
      tone: 'danger',
      title: "Couldn't send the email",
      message: 'Try again later.',
      action: { kind: 'send', label: 'Send verify email', busy: false, emphasis: 'strong' },
    });
  });

  it('says the same when the api could not be reached', () => {
    expect(stepAfterSend(undefined, undefined)).toBe(stepAfterSend(502, undefined));
  });

  it('says too many verify emails were sent when the api pauses sending', () => {
    const step = stepAfterSend(429, problem(429, 'too_many_attempts'));

    expect(unverifiedAt(step)).toMatchObject({
      title: 'Too many verify emails sent',
      message: 'Try again in a few minutes.',
    });
  });

  it('says how long to wait, with the button kept, when the flood limit refused the send', () => {
    const step = stepAfterSend(429, {
      ...problem(429, 'rate_limited'),
      detail: 'Too many requests. Try again in 7 seconds.',
    });

    expect(unverifiedAt(step)).toMatchObject({
      tone: 'danger',
      title: "Couldn't send the email",
      message: 'Too many requests. Try again in 7 seconds.',
      action: { kind: 'send', label: 'Send verify email', busy: false, emphasis: 'strong' },
    });
  });

  it('shows nothing once the api says the email is already verified', () => {
    const step = stepAfterSend(409, problem(409, 'already_verified'));

    expect(unverifiedAt(step)).toBeUndefined();
  });
});

describe('the verify notice for a verified user', () => {
  it('shows no strip, dot or box', () => {
    expect(verifyNotice({ emailVerified: true, email, step: 'ready' })).toBeUndefined();
  });
});

/** A browser storage kept in memory, as `localStorage` would keep it. */
function memoryStorage(): NoticeStorage {
  const kept = new Map<string, string>();
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => {
      kept.set(key, value);
    },
  };
}

const failing = (): NoticeStorage => {
  throw new Error('SecurityError: storage is blocked');
};

const pressed = new Date('2026-10-12T09:00:00Z');
const later = (ms: number) => new Date(pressed.getTime() + ms);
const threeDays = 3 * 24 * 60 * 60 * 1000;

describe('"Remind me later"', () => {
  it('hides only the strip, keeping the dot and the menu box', () => {
    const storage = memoryStorage();
    remindLater(() => storage, 'u1', pressed);

    const putOff = stripPutOff(() => storage, 'u1', later(1000));

    expect(
      verifyNotice({ emailVerified: false, email, step: 'ready', stripPutOff: putOff }),
    ).toMatchObject({ strip: false, dot: true, menuBox: true });
  });

  it('puts the strip off for 3 days, then it comes back', () => {
    const storage = memoryStorage();
    remindLater(() => storage, 'u1', pressed);

    expect(stripPutOff(() => storage, 'u1', later(threeDays - 1000))).toBe(true);
    expect(stripPutOff(() => storage, 'u1', later(threeDays))).toBe(false);
  });

  it('puts it off only for the person who pressed it in this browser', () => {
    const storage = memoryStorage();
    remindLater(() => storage, 'u1', pressed);

    expect(stripPutOff(() => storage, 'u2', later(1000))).toBe(false);
  });

  it('is not put off before anyone pressed it, or when the kept time is unreadable', () => {
    const storage = memoryStorage();

    expect(stripPutOff(() => storage, 'u1', pressed)).toBe(false);

    const garbled: NoticeStorage = { getItem: () => 'soon', setItem: () => undefined };

    expect(stripPutOff(() => garbled, 'u1', pressed)).toBe(false);
  });

  it('still shows the strip when browser storage fails', () => {
    expect(() => {
      remindLater(failing, 'u1', pressed);
    }).not.toThrow();
    expect(stripPutOff(failing, 'u1', later(1000))).toBe(false);

    const brokenRead: NoticeStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => undefined,
    };

    expect(stripPutOff(() => brokenRead, 'u1', later(1000))).toBe(false);
  });
});
