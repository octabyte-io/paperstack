'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { Outcome } from '@paperstack/ui/components/outcome';
import { Link2Off, LoaderCircle, RotateCw } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { SetNewPasswordForm } from '@/components/reset-password/set-new-password-form';
import { createApiClient } from '@/lib/api/client';
import { linkToken } from '@/link-token';
import { type ResetLookupOutcome, resetLookupProblemToOutcome } from '@/reset-password-form-state';

/** What the link in the address leads to: its token (if any) and what looking it up found. */
async function lookUp(hash: string): Promise<{ token?: string; outcome: ResetLookupOutcome }> {
  const token = linkToken(hash);
  if (token === undefined) return { outcome: { kind: 'dead' } };
  try {
    const { data, error, response } = await createApiClient().POST(
      '/api/v1/password-resets/lookup',
      { body: { token } },
    );
    if (data) return { token, outcome: { kind: 'found', email: data.email } };
    return {
      token,
      outcome: resetLookupProblemToOutcome(error, response.headers.get('retry-after')),
    };
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return { token, outcome: resetLookupProblemToOutcome(undefined, null) };
  }
}

function DeadLink() {
  return (
    <Outcome
      icon={Link2Off}
      tone="neutral"
      title="This reset link no longer works"
      action={
        <Link
          href="/forgot-password"
          className={buttonVariants({ size: 'lg', variant: 'primary', className: 'w-full' })}
        >
          Ask for a new one
        </Link>
      }
    >
      <p>
        A reset link works once, for 1 hour, and asking again replaces the older one. Ask for a new
        link to choose your password.
      </p>
    </Outcome>
  );
}

/**
 * The set-new-password page's card: reads the link's token from the address's `#` (it never
 * reaches a server), checks it at once, then shows the form, the dead-link screen (whether the
 * link was dead on opening or died before saving) or what went wrong.
 */
export function ResetPasswordCard() {
  const [token, setToken] = useState<string>();
  const [lookup, setLookup] = useState<ResetLookupOutcome | 'checking'>('checking');

  useEffect(() => {
    void lookUp(window.location.hash).then((found) => {
      setToken(found.token);
      setLookup(found.outcome);
    });
  }, []);

  if (lookup === 'checking') {
    return (
      <p role="status" className="flex items-center justify-center gap-2 py-8 text-sm text-ink-2">
        <LoaderCircle className="size-4 animate-spin" />
        Checking your reset link…
      </p>
    );
  }
  switch (lookup.kind) {
    case 'dead':
      return <DeadLink />;
    case 'trouble':
      return (
        <div className="space-y-5">
          <Alert tone={lookup.banner.tone} title={lookup.banner.title}>
            {lookup.banner.text}
          </Alert>
          <Button
            size="lg"
            className="w-full"
            onClick={() => {
              window.location.reload();
            }}
          >
            <RotateCw />
            Try again
          </Button>
        </div>
      );
    case 'found':
      return (
        <SetNewPasswordForm
          token={token ?? ''}
          email={lookup.email}
          onDead={() => {
            setLookup({ kind: 'dead' });
          }}
        />
      );
  }
}
