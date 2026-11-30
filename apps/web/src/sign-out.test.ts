import { describe, expect, it } from 'vitest';
import { signOut } from './sign-out';

describe('signing out', () => {
  it('ends the session on the server, then goes to sign-in with the signed-out note', async () => {
    const steps: string[] = [];

    await signOut({
      endSession: () => {
        steps.push('end session');
        return Promise.resolve();
      },
      go: (address) => steps.push(`go to ${address}`),
    });

    expect(steps).toEqual(['end session', 'go to /sign-in?signed-out=1']);
  });

  it('still goes to sign-in when the api could not be reached', async () => {
    const went: string[] = [];

    await signOut({
      endSession: () => Promise.reject(new TypeError('fetch failed')),
      go: (address) => went.push(address),
    });

    expect(went).toEqual(['/sign-in?signed-out=1']);
  });
});
