'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { TextField } from '@paperstack/ui/components/text-field';
import { LoaderCircle } from 'lucide-react';
import { type SubmitEvent, useEffect, useId, useRef, useState } from 'react';
import { RolePicker } from '@/components/team/role-picker';
import { type CreatedInvite, type InviteFormState, sendInvite } from '@/invite-form-state';
import { firstInviteRole, type GivableRole, roleChoice } from '@/roles';

/**
 * The invite form in the Team page's panel: the email, and the role picker starting on Member with
 * the chosen role's summary under it. The browser only gets HTML hints (`noValidate`): the api is
 * the judge. On success `onInvited` gets the saved invite and whether its email went.
 */
export function InviteForm({ onInvited }: { onInvited: (invite: CreatedInvite) => void }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<InviteFormState>();
  const [role, setRole] = useState<GivableRole>(firstInviteRole);
  const roleId = useId();
  const formRef = useRef<HTMLFormElement>(null);

  // After a failed invite: go back to the email to fix it.
  useEffect(() => {
    if (failure) formRef.current?.querySelector<HTMLInputElement>('input[name="email"]')?.focus();
  }, [failure]);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get('email');
    setBusy(true);
    void sendInvite({ email: typeof email === 'string' ? email : '', role }).then((result) => {
      setBusy(false);
      if ('id' in result) onInvited(result);
      else setFailure(result);
    });
  };

  return (
    <form ref={formRef} noValidate onSubmit={onSubmit} className="pt-3">
      <h2 className="text-base leading-snug font-semibold">Invite someone by email</h2>
      <p className="mt-1 text-sm text-ink-2">
        Pick what they can do. They get an email with a link to join.
      </p>
      {failure?.banner && (
        <div className="mt-4">
          <Alert tone={failure.banner.tone} title={failure.banner.title}>
            {failure.banner.text}
          </Alert>
        </div>
      )}
      <fieldset disabled={busy} className="mt-4">
        <TextField
          name="email"
          type="email"
          label="Email"
          placeholder="jane@acme.com"
          error={failure?.fieldErrors.email}
          required
          maxLength={254}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
        />
        <div className="mt-4">
          <span aria-hidden className="text-sm font-medium">
            Role
          </span>
          <div className="mt-1">
            <RolePicker
              value={role}
              onChange={setRole}
              label="Role"
              fullWidth
              disabled={busy}
              aria-describedby={`${roleId}-summary`}
            />
          </div>
          <p id={`${roleId}-summary`} className="mt-1.5 text-label text-ink-2">
            {roleChoice(role).summary}
          </p>
        </div>
      </fieldset>
      <Button
        type="submit"
        variant="primary"
        size="lg"
        disabled={busy}
        focusableWhenDisabled
        className="mt-4 w-full"
      >
        {busy ? (
          <>
            <LoaderCircle className="animate-spin" />
            Inviting…
          </>
        ) : (
          'Invite'
        )}
      </Button>
    </form>
  );
}
