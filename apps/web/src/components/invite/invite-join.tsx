'use client';

import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { Outcome } from '@paperstack/ui/components/outcome';
import { ArrowRight, Link2Off, LoaderCircle, RotateCw, UserCheck, UserX } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  type AcceptFormState,
  inviteScreen,
  type LookupOutcome,
  lookupProblemToOutcome,
} from '@/accept-form-state';
import { AcceptForm } from '@/components/invite/accept-form';
import { FormBanner } from '@/components/form-banner';
import type { Banner } from '@/form-problem';
import { createApiClient } from '@/lib/api/client';
import { linkToken } from '@/link-token';
import type { SignedIn } from '@/signed-in';
import { alreadyOnTeamAddress } from '@/sign-in-address';

/** What the link in the address leads to: its token (if any) and what looking it up found. */
async function lookUp(hash: string): Promise<{ token?: string; outcome: LookupOutcome }> {
  const token = linkToken(hash);
  if (token === undefined) return { outcome: { kind: 'dead' } };
  try {
    const { data, error, response } = await createApiClient().POST('/api/v1/invites/lookup', {
      body: { token },
    });
    if (data) return { token, outcome: { kind: 'found', invite: data } };
    return { token, outcome: lookupProblemToOutcome(error, response.headers.get('retry-after')) };
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return { token, outcome: lookupProblemToOutcome(undefined, null) };
  }
}

const fullWidth = { size: 'lg', className: 'w-full' } as const;

function DeadLink() {
  return (
    <Outcome
      icon={Link2Off}
      tone="neutral"
      title="This invite link no longer works"
      action={
        <Link href="/sign-in" className={buttonVariants(fullWidth)}>
          I can already sign in
        </Link>
      }
    >
      <p>Ask the person who invited you for a new one.</p>
    </Outcome>
  );
}

function AlreadyOnTeam({ email }: { email: string }) {
  return (
    <Outcome
      icon={UserCheck}
      tone="neutral"
      title="You're already on the team"
      action={
        <Link
          href={alreadyOnTeamAddress(email)}
          className={buttonVariants({ ...fullWidth, variant: 'primary' })}
        >
          Sign in
          <ArrowRight />
        </Link>
      }
    >
      <p>
        <span className="font-medium text-ink">{email}</span> can already sign in here. Sign in with
        it instead.
      </p>
    </Outcome>
  );
}

/** The email is on the team but deactivated: signing in can't work, so only who to ask. */
function DeactivatedOnTeam() {
  return (
    <Outcome icon={UserX} tone="neutral" title="You've been deactivated on this team">
      <p>This email is on the team but deactivated. Ask the owner or an admin.</p>
    </Outcome>
  );
}

/**
 * The join card when the link couldn't be looked up (too many tries, or server trouble): the
 * trouble as a banner on it, and Try again. Looking a link up never spends it, so it still works.
 */
function LookupTrouble({ banner, onTryAgain }: { banner: Banner; onTryAgain: () => void }) {
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Join your team</h1>
      <p className="mt-1 text-sm text-ink-2">
        Your invite link wasn&apos;t checked yet, so it still works.
      </p>
      <FormBanner banner={banner} />
      <div className="mt-6">
        <Button {...fullWidth} onClick={onTryAgain}>
          <RotateCw />
          Try again
        </Button>
      </div>
    </div>
  );
}

/**
 * The invite page's card: reads the link's token from the address's `#` (it never reaches a
 * server), looks it up, then shows the accept form, the dead-link screen, or the join card with what went
 * wrong on it.
 * `signedIn` is whoever is signed in on this browser, warned that joining signs them out here.
 */
export function InviteJoin({ signedIn }: { signedIn?: SignedIn }) {
  const [token, setToken] = useState<string>();
  const [lookup, setLookup] = useState<LookupOutcome | 'checking'>('checking');
  const [accepted, setAccepted] = useState<AcceptFormState>();

  const check = useCallback(() => {
    void lookUp(window.location.hash).then((found) => {
      setToken(found.token);
      setLookup(found.outcome);
    });
  }, []);
  useEffect(check, [check]);
  const checkAgain = () => {
    setLookup('checking');
    check();
  };

  const screen = inviteScreen(lookup, signedIn, accepted);
  switch (screen.kind) {
    case 'checking':
      return (
        <p role="status" className="flex items-center justify-center gap-2 py-8 text-sm text-ink-2">
          <LoaderCircle className="size-4 animate-spin" />
          Checking link…
        </p>
      );
    case 'dead':
      return <DeadLink />;
    case 'already-on-team':
      return <AlreadyOnTeam email={screen.email} />;
    case 'deactivated-on-team':
      return <DeactivatedOnTeam />;
    case 'trouble':
      return <LookupTrouble banner={screen.banner} onTryAgain={checkAgain} />;
    case 'form':
      return (
        <AcceptForm
          token={token ?? ''}
          invite={screen.invite}
          signedInAs={screen.signedInAs}
          onEnd={setAccepted}
        />
      );
  }
}
