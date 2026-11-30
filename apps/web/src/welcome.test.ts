import { describe, expect, it } from 'vitest';
import { showsWelcome, welcomeAddress, withoutWelcome } from './welcome';

describe('the welcome marker', () => {
  it('is where joining with an invite lands: Documents with the marker', () => {
    expect(welcomeAddress).toBe('/?welcome=1');
    expect(showsWelcome({ welcome: '1' })).toBe(true);
  });

  it('shows no welcome without the marker, as on a later sign-in', () => {
    expect(showsWelcome({})).toBe(false);
    expect(showsWelcome({ next: '/' })).toBe(false);
  });

  it('drops only the marker from the address on closing, keeping the rest', () => {
    expect(withoutWelcome('https://docs.acme.com/?welcome=1')).toBe('/');
    expect(withoutWelcome('http://localhost:3000/?page=2&welcome=1#top')).toBe('/?page=2#top');
  });
});
