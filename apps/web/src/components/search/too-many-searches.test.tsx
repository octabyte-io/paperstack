// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooManySearches } from './too-many-searches';

/** What the Try again button asked of the router. */
const router = vi.hoisted(() => ({ refreshed: 0, moved: [] as string[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: () => (router.refreshed += 1),
    push: (address: string) => router.moved.push(address),
    replace: (address: string) => router.moved.push(address),
  }),
}));

afterEach(() => {
  cleanup();
  router.refreshed = 0;
  router.moved.length = 0;
});

describe('the results area when the flood limit refused the search', () => {
  it('says how long to wait, and nothing retries by itself', () => {
    vi.useFakeTimers();
    render(<TooManySearches retryAfter="8" />);

    expect(screen.getByText('Too many searches right now. Try again in 8 seconds.')).toBeDefined();
    vi.advanceTimersByTime(60_000);
    vi.useRealTimers();
    expect(router.refreshed).toBe(0);
  });

  it('says minutes from 60 seconds, and "in a moment" without a wait', () => {
    const { rerender } = render(<TooManySearches retryAfter="90" />);
    expect(screen.getByText('Too many searches right now. Try again in 2 minutes.')).toBeDefined();

    rerender(<TooManySearches retryAfter={null} />);
    expect(screen.getByText('Too many searches right now. Try again in a moment.')).toBeDefined();
  });

  it('runs the same search again on Try again, staying on the address that holds its words and filters', async () => {
    render(<TooManySearches retryAfter="8" />);

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(router.refreshed).toBe(1);
    expect(router.moved).toEqual([]);
  });
});
