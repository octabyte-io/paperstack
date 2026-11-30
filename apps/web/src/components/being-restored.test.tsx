// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BeingRestored } from '@/components/being-restored';

/** What the api answers the page's checks with, one per check (the last one repeats). */
const answers: (() => Promise<Response>)[] = [];

const beingRestored = () =>
  Promise.resolve(new Response(JSON.stringify({ code: 'being_restored' }), { status: 503 }));
const restarting = () => Promise.reject(new TypeError('fetch failed'));
const normal = () => Promise.resolve(new Response(JSON.stringify({ done: true }), { status: 200 }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => (answers.length > 1 ? answers.shift() : answers[0])?.()),
  );
});

afterEach(() => {
  cleanup();
  answers.length = 0;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Lets the page make one more check, and its answer arrive. */
const nextCheck = () => act(() => vi.advanceTimersByTimeAsync(3000));

describe('the being-restored page', () => {
  it('says PaperStack is being restored', () => {
    render(<BeingRestored comeBack={() => undefined} />);

    expect(screen.getByRole('heading', { name: 'PaperStack is being restored' })).toBeDefined();
  });

  it('waits while the restore runs and the api restarts, then comes back by itself', async () => {
    answers.push(beingRestored, restarting, normal);
    const comeBack = vi.fn();
    render(<BeingRestored comeBack={comeBack} />);

    await nextCheck();
    await nextCheck();
    expect(comeBack).not.toHaveBeenCalled();

    await nextCheck();
    expect(comeBack).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith('/api/v1/setup', { cache: 'no-store' });
  });
});
