import { buttonVariants } from '@paperstack/ui/components/button';
import { Lock } from 'lucide-react';
import Link from 'next/link';

/**
 * What a page shows, inside the app frame and at its own address, in place of its content when the
 * signed-in person's role may not open it. The same screen for every such page; roles aren't named.
 */
export function NoAccess() {
  return (
    <div className="grid place-items-center px-6 py-16 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-hover text-ink-2">
        <Lock className="size-6" strokeWidth={1.75} />
      </span>
      <h1 className="mt-3 font-medium">You don&apos;t have access to this page</h1>
      <p className="mt-1 text-sm text-ink-2">Ask an Owner or Admin if you need it.</p>
      <Link href="/" className={buttonVariants({ variant: 'primary', className: 'mt-5' })}>
        Go to documents
      </Link>
    </div>
  );
}
