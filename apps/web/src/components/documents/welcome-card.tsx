'use client';

import { Button } from '@paperstack/ui/components/button';
import { Card } from '@paperstack/ui/components/card';
import { PartyPopper, X } from 'lucide-react';
import { useState } from 'react';
import { withoutWelcome } from '@/welcome';

/**
 * The welcome for someone who just joined with an invite, above their team's documents. Closing it
 * removes the welcome marker from the address, so it stays across reloads until closed and never
 * comes back.
 */
export function WelcomeCard({ email }: { email: string }) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <div className="px-4 pt-4 sm:px-5">
      <Card role="status" className="flex items-start gap-3 p-4 text-sm">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-success/12 text-success">
          <PartyPopper className="size-4" strokeWidth={1.75} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium">Welcome to the team</p>
          <p className="mt-0.5 text-ink-2">
            These are your team's documents. Next time, sign in with{' '}
            <span className="font-medium break-all text-ink">{email}</span>.
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close welcome"
          onClick={() => {
            window.history.replaceState(window.history.state, '', withoutWelcome(location.href));
            setOpen(false);
          }}
        >
          <X />
        </Button>
      </Card>
    </div>
  );
}
