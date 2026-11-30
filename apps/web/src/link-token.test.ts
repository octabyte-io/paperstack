import { describe, expect, it } from 'vitest';
import { linkToken } from './link-token';

describe('reading the token from the link', () => {
  it('takes what follows the #', () => {
    expect(linkToken('#AbC-12_xyz')).toBe('AbC-12_xyz');
  });

  it('ignores spaces copied around it', () => {
    expect(linkToken('#%20AbC-12_xyz%20')).toBe('AbC-12_xyz');
  });

  it.each(['', '#', '#not a token', '#abc/def', '#%E0%A4%A'])('finds no token in %j', (hash) => {
    expect(linkToken(hash)).toBeUndefined();
  });
});
