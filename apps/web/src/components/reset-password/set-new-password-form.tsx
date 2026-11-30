'use client';

import { Button } from '@paperstack/ui/components/button';
import { LoaderCircle } from 'lucide-react';
import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import { FormBanner } from '@/components/form-banner';
import { NewPasswordField } from '@/components/new-password-field';
import { createApiClient } from '@/lib/api/client';
import { type ResetFormState, resetProblemToFormState } from '@/reset-password-form-state';
import { passwordChangedAddress } from '@/sign-in-address';

/** Sends the new password to `POST /api/v1/password-resets/complete`: `'changed'`, or what the form shows next. */
async function complete(token: string, password: string): Promise<'changed' | ResetFormState> {
  try {
    const { error, response } = await createApiClient().POST('/api/v1/password-resets/complete', {
      body: { token, password },
    });
    if (response.status === 204) return 'changed';
    return resetProblemToFormState(error, response.headers.get('retry-after'));
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return resetProblemToFormState(undefined, null);
  }
}

/**
 * The "Choose a new password" form: one password field with the eye and a live checklist that
 * ticks as the user types. The checklist is only a hint (`noValidate`): the api's message shows
 * under the field. On success the page replaces itself with sign-in, the email filled in and a
 * "Password changed" note; a link that died meanwhile goes to `onDead`.
 */
export function SetNewPasswordForm({
  token,
  email,
  onDead,
}: {
  token: string;
  /** Whose password the link resets, as the api answered. */
  email: string;
  onDead: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState('');
  const [failure, setFailure] = useState<Extract<ResetFormState, { kind: 'fix' }>>();
  const formRef = useRef<HTMLFormElement>(null);

  // After a failed attempt, take the user back to the password.
  useEffect(() => {
    if (failure)
      formRef.current?.querySelector<HTMLInputElement>('input[name="password"]')?.focus();
  }, [failure]);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    void complete(token, password).then((result) => {
      if (result === 'changed') {
        window.location.replace(passwordChangedAddress(email));
        return;
      }
      if (result.kind === 'dead') onDead();
      else setFailure(result);
      setBusy(false);
    });
  };

  const banner = failure?.banner;
  return (
    <form ref={formRef} noValidate onSubmit={onSubmit}>
      <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
      <p className="mt-1 text-sm text-ink-2">
        For <span className="font-medium break-all text-ink">{email}</span>.
      </p>
      <FormBanner banner={banner} />
      {/* For password managers: the account this new password belongs to. */}
      <input type="email" name="username" value={email} autoComplete="username" readOnly hidden />
      <fieldset disabled={busy} className="mt-6">
        <NewPasswordField
          name="password"
          error={failure?.fieldErrors.password}
          value={password}
          onChange={setPassword}
          checklist={{ email }}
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
            Saving…
          </>
        ) : (
          'Save new password'
        )}
      </Button>
    </form>
  );
}
