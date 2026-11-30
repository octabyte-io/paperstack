'use client';

import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { LoaderCircle, Settings } from 'lucide-react';
import Link from 'next/link';
import type { NoticeAction as Action } from '@/verify-notice';

/**
 * The verify notice's one button: send the verify email (again), busy while sending, or a link to
 * set up email first. A strong button stands out (the first send); a plain one doesn't.
 */
export function NoticeAction({ action, onSend }: { action: Action; onSend: () => void }) {
  if (action.kind === 'set-up') {
    return (
      <Link href={action.href} className={buttonVariants({ variant: 'primary', size: 'sm' })}>
        <Settings aria-hidden strokeWidth={1.75} />
        {action.label}
      </Link>
    );
  }
  return (
    <Button
      size="sm"
      variant={action.emphasis === 'strong' ? 'primary' : 'secondary'}
      disabled={action.busy}
      aria-busy={action.busy}
      onClick={onSend}
    >
      {action.busy && <LoaderCircle aria-hidden className="animate-spin" />}
      {action.label}
    </Button>
  );
}
