'use client';

import { Button } from '@paperstack/ui/components/button';
import { PasswordField } from '@paperstack/ui/components/text-field';
import { LoaderCircle } from 'lucide-react';
import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import {
  type ChangePasswordFormState,
  changePasswordProblemToFormState,
} from '@/change-password-form-state';
import { FormBanner } from '@/components/form-banner';
import { NewPasswordField } from '@/components/new-password-field';
import { createApiClient } from '@/lib/api/client';

/** Sends the change to `PUT /api/v1/me/password`: `'changed'`, or what the form shows next. */
async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<'changed' | ChangePasswordFormState> {
  try {
    const { error, response } = await createApiClient().PUT('/api/v1/me/password', {
      body: { currentPassword, newPassword },
    });
    if (response.status === 204) return 'changed';
    return changePasswordProblemToFormState(error, response.headers.get('retry-after'));
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return changePasswordProblemToFormState(undefined, null);
  }
}

/**
 * The change-password form: the current password, then the new one with the eye and the live
 * checklist (also "Different from your current one"), then Change and Cancel. The checklist is
 * only a hint (`noValidate`): the api's messages show under the fields. On success the api has
 * already moved this browser to a fresh session, so `onChanged` only has to say so.
 */
export function ChangePasswordForm({
  email,
  onChanged,
  onCancel,
}: {
  /** The signed-in user's email: the new password must not be it. */
  email: string;
  onChanged: () => void;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [failure, setFailure] = useState<ChangePasswordFormState>();
  const formRef = useRef<HTMLFormElement>(null);

  // After a failed attempt, take the user to the first field that needs them.
  useEffect(() => {
    if (!failure) return;
    const { currentPassword, newPassword } = failure.fieldErrors;
    const first =
      currentPassword === undefined && newPassword !== undefined
        ? 'newPassword'
        : 'currentPassword';
    formRef.current?.querySelector<HTMLInputElement>(`input[name="${first}"]`)?.focus();
  }, [failure]);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    void changePassword(current, password).then((result) => {
      setBusy(false);
      if (result === 'changed') onChanged();
      else setFailure(result);
    });
  };

  return (
    <form ref={formRef} noValidate onSubmit={onSubmit}>
      <FormBanner banner={failure?.banner} />
      {/* For password managers: the account whose password this changes. */}
      <input type="email" name="username" value={email} autoComplete="username" readOnly hidden />
      <fieldset disabled={busy} className="mt-4 space-y-4">
        <PasswordField
          name="currentPassword"
          label="Current password"
          error={failure?.fieldErrors.currentPassword}
          value={current}
          onChange={(event) => {
            setCurrent(event.target.value);
          }}
          required
          autoComplete="current-password"
          autoFocus
        />
        <NewPasswordField
          name="newPassword"
          error={failure?.fieldErrors.newPassword}
          value={password}
          onChange={setPassword}
          checklist={{ email, current }}
        />
      </fieldset>
      <div className="mt-6 flex justify-end gap-2">
        <Button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={busy} focusableWhenDisabled>
          {busy ? (
            <>
              <LoaderCircle className="animate-spin" />
              Changing…
            </>
          ) : (
            'Change'
          )}
        </Button>
      </div>
    </form>
  );
}
