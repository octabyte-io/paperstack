'use client';

import { Button } from '@paperstack/ui/components/button';
import { Clock, RotateCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { EmptyNote } from '@/components/empty-note';
import { tooManySearchesText } from '@/form-problem';

/**
 * The results area when the api's flood limit refused the search: how long to wait (from the
 * answer's `Retry-After` header, `retryAfter`), and Try again, which runs the same search again.
 * The words and filters stay as they are: they live in the page's address, which doesn't change.
 * Nothing retries by itself.
 */
export function TooManySearches({ retryAfter }: { retryAfter: string | null }) {
  const router = useRouter();
  return (
    <EmptyNote icon={Clock} title={tooManySearchesText(retryAfter)}>
      <Button
        className="mt-3"
        onClick={() => {
          router.refresh();
        }}
      >
        <RotateCw aria-hidden />
        Try again
      </Button>
    </EmptyNote>
  );
}
