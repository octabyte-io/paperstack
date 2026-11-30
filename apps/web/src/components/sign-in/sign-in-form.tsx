'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { PasswordField, TextField } from '@paperstack/ui/components/text-field';
import { LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import { cleanNext } from '@/clean-next';
import type { Banner } from '@/form-problem';
import { createApiClient } from '@/lib/api/client';
import {
  type SignInBody,
  type SignInFormState,
  signInProblemToFormState,
} from '@/sign-in-form-state';

/** What the person typed ('' when missing). */
function enteredValues(form: FormData): SignInBody {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };
  return { email: text('email'), password: text('password') };
}

/** Sends the form to `POST /api/v1/session`: `'signed-in'`, or what the form shows next. */
async function signIn(form: FormData): Promise<'signed-in' | SignInFormState> {
  try {
    const { data, error, response } = await createApiClient().POST('/api/v1/session', {
      body: enteredValues(form),
    });
    if (data) return 'signed-in';
    return signInProblemToFormState(error, response.headers.get('retry-after'));
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return signInProblemToFormState(undefined, null);
  }
}

/**
 * The sign-in form. The browser only gets HTML hints (`noValidate`): the api is the judge. One
 * banner spot: how the person arrived (`arrival`) until the first attempt, then that attempt's
 * message. On success the page replaces itself with `next` (cleaned again here), so Back doesn't
 * return to the form.
 */
export function SignInForm({
  email,
  next,
  arrival,
}: {
  /** The email to fill in (from setup); the cursor then starts in Password. */
  email?: string;
  next?: string;
  arrival?: Banner;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SignInFormState>();
  const formRef = useRef<HTMLFormElement>(null);

  // After a failed attempt: empty the password if needed, then go to the field to fix.
  useEffect(() => {
    const form = formRef.current;
    if (!form || !failure) return;
    const password = form.querySelector<HTMLInputElement>('input[name="password"]');
    if (password && failure.clearPassword) password.value = '';
    const invalid = form.querySelector<HTMLInputElement>('[aria-invalid="true"]');
    (invalid ?? (failure.clearPassword ? password : null))?.focus();
  }, [failure]);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    void signIn(form).then((result) => {
      if (result === 'signed-in') {
        window.location.replace(cleanNext(next));
        return;
      }
      setFailure(result);
      setBusy(false);
    });
  };

  const banner = failure ? failure.banner : arrival;
  const errors = failure?.fieldErrors ?? {};
  return (
    <form ref={formRef} noValidate onSubmit={onSubmit}>
      <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
      <p className="mt-1 text-sm text-ink-2">Welcome back to PaperStack.</p>
      {banner && (
        <div className="mt-5">
          <Alert tone={banner.tone} title={banner.title}>
            {banner.text}
          </Alert>
        </div>
      )}
      <fieldset disabled={busy} className="mt-6 space-y-4">
        <TextField
          name="email"
          type="email"
          label="Email"
          placeholder="jane@acme.com"
          defaultValue={email}
          error={errors.email}
          required
          maxLength={254}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus={email === undefined}
        />
        <PasswordField
          name="password"
          label="Password"
          labelAside={
            <Link
              href="/forgot-password"
              className="font-medium text-accent underline-offset-2 hover:underline"
            >
              Forgot password?
            </Link>
          }
          error={errors.password}
          required
          maxLength={1024}
          autoComplete="current-password"
          autoFocus={email !== undefined}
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
            Signing in…
          </>
        ) : (
          'Sign in'
        )}
      </Button>
    </form>
  );
}
