'use client';

import { PageBody } from '@paperstack/ui/components/page-body';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { SingleCardShell } from '@paperstack/ui/components/single-card-shell';
import { useEffect } from 'react';
import { reloadPage } from '@/lib/api/being-restored';

/** How often the page asks whether the restore is done. */
const checkEveryMs = 3000;

/**
 * Says PaperStack is being restored, in place of the page asked for. Every few seconds it asks
 * the api (on the page's own address) whether setup is done; once the api answers normally again,
 * the restore is over and `comeBack` (by default, loading the page asked for again) runs. Until
 * then any other answer, the api restarting at the end of the restore included, means waiting.
 */
export function BeingRestored({ comeBack = reloadPage }: { comeBack?: () => void }) {
  useEffect(() => {
    let checking = false;
    const timer = setInterval(() => {
      if (checking) return;
      checking = true;
      fetch('/api/v1/setup', { cache: 'no-store' })
        .then((response) => {
          if (response.ok) comeBack();
        })
        .catch(() => undefined)
        .finally(() => {
          checking = false;
        });
    }, checkEveryMs);
    return () => {
      clearInterval(timer);
    };
  }, [comeBack]);

  return (
    <SingleCardShell>
      <PageHeader
        title="PaperStack is being restored"
        description="Whoever runs this server is bringing it back from a backup."
      />
      <PageBody>
        <p className="text-sm text-ink-2">
          Nothing can be opened or changed until the restore is done. This page comes back by itself
          once it is, usually within a few minutes; you may need to sign in again.
        </p>
      </PageBody>
    </SingleCardShell>
  );
}
