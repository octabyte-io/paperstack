'use client';

import { useMediaQuery } from '@/components/use-media-query';

/** Whether the screen is phone width (below Tailwind's `md` breakpoint, where panels fill the screen and pop-overs become bottom sheets); `false` on the server, where nothing is shown yet. */
export function usePhone(): boolean {
  return useMediaQuery('(width < 48rem)');
}
