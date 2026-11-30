'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { setRouterRefresh } from '@/lib/api/not-allowed';

/**
 * Hands the open page's router refresh to the shared browser-side api client, so a call refused
 * with `not_allowed` can soft-refresh the page's server data. Renders nothing.
 */
export function SoftRefresh() {
  const router = useRouter();
  useEffect(() => {
    setRouterRefresh(() => {
      router.refresh();
    });
    return () => {
      setRouterRefresh(undefined);
    };
  }, [router]);
  return null;
}
