'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { Outcome } from '@paperstack/ui/components/outcome';
import { ArrowRight, Link2Off, LoaderCircle, MailCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { createApiClient } from '@/lib/api/client';
import type { SignedIn } from '@/signed-in';
import { type ConfirmAnswer, type VerifyScreen, verifyPage } from '@/verify-page-state';

/** Sends the token to the api; status `0` when it didn't answer. */
async function confirm(token: string): Promise<ConfirmAnswer> {
  try {
    const { error, response } = await createApiClient().POST('/api/v1/email-verification/confirm', {
      body: { token },
    });
    return { status: response.status, body: error };
  } catch {
    return { status: 0 };
  }
}

/** Follows the address's `#`; on the server there is none to read yet. */
function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
  };
}

const fullWidth = { size: 'lg', className: 'w-full' } as const;

const goToPaperStack = (
  <Link href="/" className={buttonVariants({ ...fullWidth, variant: 'primary' })}>
    Go to PaperStack
    <ArrowRight />
  </Link>
);

function Result({ screen }: { screen: Exclude<VerifyScreen, { kind: 'ready' }> }) {
  switch (screen.kind) {
    case 'verified':
      return (
        <Outcome
          icon={MailCheck}
          tone="success"
          title="Your email is verified."
          action={goToPaperStack}
        >
          <p>Emails from PaperStack, like password resets, can now reach you.</p>
        </Outcome>
      );
    case 'already-verified':
      return (
        <Outcome
          icon={MailCheck}
          tone="success"
          title="Your email is already verified"
          action={goToPaperStack}
        >
          <p>There's nothing more to do.</p>
        </Outcome>
      );
    case 'dead':
      return (
        <Outcome
          icon={Link2Off}
          tone="neutral"
          title="This verify link no longer works"
          action={
            <Link href="/sign-in" className={buttonVariants(fullWidth)}>
              Sign in
            </Link>
          }
        >
          <p>Sign in and send a new one from your profile.</p>
        </Outcome>
      );
  }
}

/**
 * The verify page's card: reads the link's token from the address's `#` (it never reaches a
 * server) and shows one "Verify email address" button. Only pressing it asks the api, so a mail
 * scanner that opens the link can't use it up. `signedIn` is whoever is signed in on this browser.
 */
export function VerifyEmailCard({ signedIn }: { signedIn?: SignedIn }) {
  const router = useRouter();
  const hash = useSyncExternalStore(
    subscribeToHash,
    () => window.location.hash,
    () => undefined,
  );
  const page = useMemo(
    () => (hash === undefined ? undefined : verifyPage(hash, signedIn, confirm)),
    [hash, signedIn],
  );
  const [pressed, setPressed] = useState<VerifyScreen>();
  const [busy, setBusy] = useState(false);
  const screen = pressed ?? page?.opening ?? { kind: 'ready' };

  async function press() {
    if (!page) return;
    setBusy(true);
    const next = await page.press();
    setBusy(false);
    setPressed(next);
    if (next.kind === 'verified' && next.refreshSignedIn) router.refresh();
  }

  return (
    <div aria-live="polite">
      {screen.kind === 'ready' ? (
        <div className="space-y-5 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-full bg-hover text-ink-2">
            <MailCheck className="size-6" strokeWidth={1.75} />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-balance">
              Verify your email address
            </h1>
            <p className="mt-2 text-sm text-ink-2">
              Press the button to show this email address is yours.
            </p>
          </div>
          {screen.banner && (
            <Alert tone={screen.banner.tone} title={screen.banner.title}>
              {screen.banner.text}
            </Alert>
          )}
          <Button
            {...fullWidth}
            variant="primary"
            disabled={busy || !page}
            focusableWhenDisabled
            onClick={() => void press()}
          >
            {busy ? (
              <>
                <LoaderCircle className="animate-spin" />
                Verifying…
              </>
            ) : (
              'Verify email address'
            )}
          </Button>
        </div>
      ) : (
        <Result screen={screen} />
      )}
    </div>
  );
}
