'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { PasswordField, TextField } from '@paperstack/ui/components/text-field';
import { LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import {
  type AcceptFormState,
  acceptProblemToFormState,
  type InviteLookup,
} from '@/accept-form-state';
import { FormBanner } from '@/components/form-banner';
import { createApiClient } from '@/lib/api/client';
import { welcomeAddress } from '@/welcome';

/** Sends the form to `POST /api/v1/invites/accept`: `'joined'`, or what the page shows next. */
async function accept(token: string, form: FormData): Promise<'joined' | AcceptFormState> {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };
  try {
    const { data, error, response } = await createApiClient().POST('/api/v1/invites/accept', {
      body: { token, name: text('name'), password: text('password') },
    });
    if (data) return 'joined';
    return acceptProblemToFormState(error, response.headers.get('retry-after'));
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return acceptProblemToFormState(undefined, null);
  }
}

/** The warning for whoever is signed in on this browser: joining signs them out here first. */
function SignedInWarning({ name }: { name: string }) {
  return (
    <Alert tone="warning" title={`You're signed in as ${name}`}>
      Joining signs {name} out on this browser first.{' '}
      <Link href="/" className="font-medium text-accent underline-offset-2 hover:underline">
        Stay signed in as {name}
      </Link>
    </Alert>
  );
}

/**
 * The accept form: the invite's email locked, a name and a password to choose, and Join. The
 * browser doesn't check it (`noValidate`): the api's messages show under each field. On success
 * the page replaces itself with Documents and its welcome card; a failure that ends the form (dead
 * link, already on the team) goes to `onEnd`.
 */
export function AcceptForm({
  token,
  invite,
  signedInAs,
  onEnd,
}: {
  token: string;
  invite: InviteLookup;
  signedInAs?: string;
  onEnd: (state: AcceptFormState) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Extract<AcceptFormState, { kind: 'fix' }>>();
  const formRef = useRef<HTMLFormElement>(null);

  // After a failed attempt, take the person to the first field that needs fixing.
  useEffect(() => {
    formRef.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
  }, [failure]);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    void accept(token, form).then((result) => {
      if (result === 'joined') {
        window.location.replace(welcomeAddress);
        return;
      }
      if (result.kind === 'fix') setFailure(result);
      else onEnd(result);
      setBusy(false);
    });
  };

  const errors = failure?.fieldErrors ?? {};
  const banner = failure?.banner;
  return (
    <form ref={formRef} noValidate onSubmit={onSubmit}>
      <h1 className="text-2xl font-semibold tracking-tight">Join {invite.organizationName}</h1>
      <p className="mt-1 text-sm text-ink-2">
        {invite.inviterName} invited you to join {invite.organizationName}.
      </p>
      {signedInAs !== undefined && (
        <div className="mt-5">
          <SignedInWarning name={signedInAs} />
        </div>
      )}
      <FormBanner banner={banner} />
      {/* For password managers: the account this new password belongs to. */}
      <input
        type="email"
        name="username"
        value={invite.email}
        autoComplete="username"
        readOnly
        hidden
      />
      <fieldset disabled={busy} className="mt-6 space-y-4">
        <TextField
          name="email"
          type="email"
          label="Email"
          value={invite.email}
          hint="You will sign in with this."
          disabled
        />
        <TextField
          name="name"
          label="Your name"
          placeholder="Jane Doe"
          error={errors.name}
          required
          maxLength={100}
          autoComplete="name"
          autoFocus
        />
        <PasswordField
          name="password"
          label="Password"
          hint="At least 12 characters. A short sentence works well."
          error={errors.password}
          required
          minLength={12}
          maxLength={128}
          autoComplete="new-password"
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
            Joining…
          </>
        ) : (
          `Join ${invite.organizationName}`
        )}
      </Button>
    </form>
  );
}
