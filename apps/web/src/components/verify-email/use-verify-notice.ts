'use client';

import { useNow } from '@paperstack/ui/lib/use-now';
import { useRouter } from 'next/navigation';
import { useSyncExternalStore } from 'react';
import { createApiClient } from '@/lib/api/client';
import type { SignedIn } from '@/signed-in';
import {
  remindLater,
  type SendStep,
  stepAfterSend,
  stripPutOff,
  type VerifyNoticeView,
  verifyNotice,
} from '@/verify-notice';

/**
 * The notice's state for this visit, shared by the strip, the avatar menu and the Profile:
 * the send button's step, and whether "Remind me later" was pressed. It lives until the page is
 * loaded afresh, so "Email isn't set up yet" stays while the user moves between pages.
 */
interface Visit {
  step: SendStep;
  remindedThisVisit: boolean;
}

let visit: Visit = { step: 'ready', remindedThisVisit: false };
const listeners = new Set<() => void>();
const firstVisit = visit;

function change(next: Partial<Visit>): void {
  visit = { ...visit, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const browserStorage = () => window.localStorage;

/** Asks the api to send a verify link to the signed-in user, and what the button shows next. */
async function sendVerifyLink(): Promise<SendStep> {
  try {
    const { error, response } = await createApiClient().POST('/api/v1/me/email-verification');
    return stepAfterSend(response.status, error);
  } catch {
    return stepAfterSend(undefined, undefined);
  }
}

/** What the verify notice shows to `user`, how to send the email, and "Remind me later". */
export function useVerifyNotice(user: SignedIn['user']): {
  view: VerifyNoticeView | undefined;
  send: () => void;
  remind: () => void;
} {
  const { step, remindedThisVisit } = useSyncExternalStore(
    subscribe,
    () => visit,
    () => firstVisit,
  );
  // Undefined on the server and while hydrating, so the strip first renders as the server sent it.
  const now = useNow();
  const router = useRouter();
  const putOff =
    remindedThisVisit || (now !== undefined && stripPutOff(browserStorage, user.id, now));

  return {
    view: verifyNotice({
      emailVerified: user.emailVerified,
      email: user.email,
      step,
      stripPutOff: putOff,
    }),
    send: () => {
      change({ step: 'sending' });
      void sendVerifyLink().then((next) => {
        change({ step: next });
        // Already verified (in another tab, say): fetch the signed-in data afresh.
        if (next === 'verified') router.refresh();
      });
    },
    remind: () => {
      remindLater(browserStorage, user.id, new Date());
      change({ remindedThisVisit: true });
    },
  };
}
