'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { Outcome } from '@paperstack/ui/components/outcome';
import { TextField } from '@paperstack/ui/components/text-field';
import { ArrowLeft, LoaderCircle, MailCheck, MailX } from 'lucide-react';
import Link from 'next/link';
import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import { type ForgotPasswordOutcome, forgotPasswordAnswer } from '@/forgot-password-form-state';
import { createApiClient } from '@/lib/api/client';

/** Asks `POST /api/v1/password-resets` for a reset link for `email`, and says what to show next. */
async function askForResetLink(email: string): Promise<ForgotPasswordOutcome> {
  try {
    const { error, response } = await createApiClient().POST('/api/v1/password-resets', {
      body: { email },
    });
    return forgotPasswordAnswer(response.status, error);
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return forgotPasswordAnswer(undefined, undefined);
  }
}

const backToSignIn = (
  <Link href="/sign-in" className={buttonVariants({ size: 'lg', className: 'w-full' })}>
    <ArrowLeft />
    Back to sign in
  </Link>
);

const textLink = 'font-medium text-accent underline-offset-2 hover:underline';

function CheckYourEmail({
  email,
  busy,
  onSendAgain,
}: {
  email: string;
  busy: boolean;
  onSendAgain: () => void;
}) {
  return (
    <Outcome icon={MailCheck} tone="success" title="Check your email" action={backToSignIn}>
      <p>
        If <span className="font-medium break-all text-ink">{email}</span> belongs to a user here, a
        reset link is on its way. It works once, for 1 hour. Asking again replaces the older link.
      </p>
      <p>
        Nothing after a few minutes? Check your spam folder, or{' '}
        <button type="button" className={textLink} disabled={busy} onClick={onSendAgain}>
          send it again
        </button>
        .
      </p>
    </Outcome>
  );
}

function EmailNotSetUp() {
  return (
    <Outcome icon={MailX} tone="neutral" title="Email isn't set up here" action={backToSignIn}>
      <p>
        PaperStack can&apos;t send you a reset link because outgoing email isn&apos;t set up on this
        server. Ask whoever runs PaperStack here to make you a reset link.
      </p>
      <div className="text-left text-xs text-ink-3">
        <p>Run this server yourself? Get a link with</p>
        <code className="mt-1.5 block rounded-ctl border border-line bg-surface p-2.5 font-mono text-ink-2">
          docker compose exec api paperstack reset-password &lt;your email&gt;
        </code>
        <p className="mt-1.5">
          (see &lsquo;Locked out?&rsquo; on the Email page of the Server guide).
        </p>
      </div>
    </Outcome>
  );
}

/**
 * The forgot-password card: one email field and "Send reset link", then "Check your email" (the
 * same whether or not a user has the email) or "Email isn't set up here". The browser doesn't
 * check the field (`noValidate`): the api is the judge.
 */
export function ForgotPasswordForm() {
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [outcome, setOutcome] = useState<ForgotPasswordOutcome>();
  const formRef = useRef<HTMLFormElement>(null);

  // After a failed try, go back to the email field.
  useEffect(() => {
    if (outcome?.kind === 'form') formRef.current?.querySelector('input')?.focus();
  }, [outcome]);

  const send = (address: string) => {
    setEmail(address);
    setBusy(true);
    void askForResetLink(address).then((next) => {
      setOutcome(next);
      setBusy(false);
    });
  };

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get('email');
    send(typeof value === 'string' ? value : '');
  };

  if (outcome?.kind === 'sent') {
    return (
      <CheckYourEmail
        email={email.trim()}
        busy={busy}
        onSendAgain={() => {
          send(email);
        }}
      />
    );
  }
  if (outcome?.kind === 'email-not-set-up') return <EmailNotSetUp />;
  const banner = outcome?.banner;
  return (
    <form ref={formRef} noValidate onSubmit={onSubmit}>
      <h1 className="text-2xl font-semibold tracking-tight">Forgot your password?</h1>
      <p className="mt-1 text-sm text-ink-2">
        Type the email you sign in with, and we&apos;ll send you a link to choose a new one.
      </p>
      {banner && (
        <div className="mt-5">
          <Alert tone={banner.tone} title={banner.title}>
            {banner.text}
          </Alert>
        </div>
      )}
      <fieldset disabled={busy} className="mt-6">
        <TextField
          name="email"
          type="email"
          label="Email"
          placeholder="jane@acme.com"
          defaultValue={email}
          error={outcome?.fieldErrors.email}
          required
          maxLength={254}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
        />
      </fieldset>
      <Button
        type="submit"
        variant="primary"
        size="lg"
        disabled={busy}
        focusableWhenDisabled
        className="mt-6 w-full"
      >
        {busy ? (
          <>
            <LoaderCircle className="animate-spin" />
            Sending…
          </>
        ) : (
          'Send reset link'
        )}
      </Button>
      <p className="mt-4 text-center text-sm">
        <Link href="/sign-in" className={textLink}>
          Back to sign in
        </Link>
      </p>
    </form>
  );
}
