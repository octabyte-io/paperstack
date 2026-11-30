'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { FormSection } from '@paperstack/ui/components/form-section';
import { Outcome } from '@paperstack/ui/components/outcome';
import { PasswordField, TextField } from '@paperstack/ui/components/text-field';
import { ArrowRight, CircleCheck, LoaderCircle, Lock } from 'lucide-react';
import Link from 'next/link';
import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import { createApiClient } from '@/lib/api/client';
import type { paths } from '@/lib/api/schema.gen';
import {
  type FinishSetupBody,
  problemToFormState,
  type SetupFormState,
  setupFields,
} from '@/setup-form-state';
import { setupDoneAddress } from '@/sign-in-address';

type FinishSetupResult =
  paths['/api/v1/setup']['post']['responses'][201]['content']['application/json'];

type Phase =
  | { kind: 'form'; busy: boolean; failure?: Extract<SetupFormState, { kind: 'fix' }> }
  | { kind: 'done'; result: FinishSetupResult }
  | { kind: 'already-done' };

/** What the person typed in each field ('' when missing). */
function enteredValues(form: FormData): FinishSetupBody {
  const body = {} as FinishSetupBody;
  for (const field of setupFields) {
    const value = form.get(field);
    body[field] = typeof value === 'string' ? value : '';
  }
  return body;
}

/** Sends the form to `POST /api/v1/setup` and says what the form shows next. */
async function finishSetup(form: FormData): Promise<Phase> {
  try {
    const { data, error } = await createApiClient().POST('/api/v1/setup', {
      body: enteredValues(form),
    });
    if (data) return { kind: 'done', result: data };
    return afterFailure(error);
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return afterFailure(undefined);
  }
}

function afterFailure(body: unknown): Phase {
  const state = problemToFormState(body);
  return state.kind === 'already-done' ? state : { kind: 'form', busy: false, failure: state };
}

/** "You're all set": what was created, and Continue to sign in with the owner's email filled in. */
function SetupDone({ result }: { result: FinishSetupResult }) {
  return (
    <Outcome
      icon={CircleCheck}
      tone="success"
      title="You're all set"
      action={
        <Link
          href={setupDoneAddress(result.owner.email)}
          className={buttonVariants({ variant: 'primary', size: 'lg', className: 'w-full' })}
        >
          Continue
          <ArrowRight />
        </Link>
      }
    >
      <p>
        <span className="font-medium text-ink">{result.organization.name}</span> is ready, and{' '}
        <span className="font-medium text-ink">{result.owner.email}</span> is its owner.
      </p>
    </Outcome>
  );
}

function AlreadyDone() {
  return (
    <Outcome
      icon={Lock}
      tone="neutral"
      title="Setup was already completed on this server"
      action={
        <Link href="/sign-in" className={buttonVariants({ size: 'lg', className: 'w-full' })}>
          Go to PaperStack
          <ArrowRight />
        </Link>
      }
    >
      <p>
        Someone finished setting up this server while you were filling in the form. Nothing you
        entered was saved.
      </p>
    </Outcome>
  );
}

/**
 * The setup form. The browser doesn't check it (`noValidate`): the api's messages are what people
 * see, each under its field. On success or when setup is already done, the form gives way to an end
 * screen.
 */
export function SetupForm() {
  const [phase, setPhase] = useState<Phase>({ kind: 'form', busy: false });
  const formRef = useRef<HTMLFormElement>(null);
  const failure = phase.kind === 'form' ? phase.failure : undefined;

  // After a failed attempt, take the person to the first field that needs fixing.
  useEffect(() => {
    formRef.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
  }, [failure]);

  if (phase.kind === 'done') return <SetupDone result={phase.result} />;
  if (phase.kind === 'already-done') return <AlreadyDone />;

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPhase({ kind: 'form', busy: true, failure });
    void finishSetup(form).then(setPhase);
  };

  const errors = failure?.fieldErrors ?? {};
  const { busy } = phase;
  return (
    <form ref={formRef} noValidate onSubmit={onSubmit}>
      <h1 className="text-2xl font-semibold tracking-tight">Set up PaperStack</h1>
      <p className="mt-1 text-sm text-ink-2">All fields are required.</p>
      {failure?.banner && (
        <div className="mt-5">
          <Alert title={failure.banner.title}>{failure.banner.text}</Alert>
        </div>
      )}
      <fieldset disabled={busy} className="mt-6 space-y-7">
        <FormSection legend="Security">
          <TextField
            name="setupCode"
            label="Setup code"
            placeholder="XXXX-XXXX"
            hint="Changes every time the api restarts."
            error={errors.setupCode}
            required
            mono="code"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
          />
          <p className="text-xs text-ink-3">
            Or run{' '}
            <code className="rounded bg-hover px-1 font-mono text-ink-2">
              docker compose exec api paperstack setup
            </code>{' '}
            on the server
          </p>
        </FormSection>
        <FormSection legend="Organization">
          <TextField
            name="organizationName"
            label="Organization name"
            placeholder="Acme Inc."
            error={errors.organizationName}
            required
            maxLength={100}
            autoComplete="organization"
          />
        </FormSection>
        <FormSection legend="Owner account">
          <TextField
            name="ownerName"
            label="Your name"
            placeholder="Jane Doe"
            error={errors.ownerName}
            required
            maxLength={100}
            autoComplete="name"
          />
          <TextField
            name="email"
            type="email"
            label="Email"
            placeholder="jane@acme.com"
            hint="You will sign in with this."
            error={errors.email}
            required
            maxLength={254}
            autoComplete="email"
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
        </FormSection>
      </fieldset>
      <Button
        type="submit"
        variant="primary"
        size="lg"
        disabled={busy}
        focusableWhenDisabled
        className="mt-7 w-full"
      >
        {busy ? (
          <>
            <LoaderCircle className="animate-spin" />
            Creating…
          </>
        ) : (
          'Create organization'
        )}
      </Button>
    </form>
  );
}
