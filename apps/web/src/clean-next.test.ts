import { describe, expect, it } from 'vitest';
import { cleanNext } from './clean-next';

describe('cleaning the page to go to after signing in', () => {
  it.each([
    '/documents',
    '/documents/42?sort=name&page=2',
    '/search?q=tax%20return#top',
    '/sign-inside',
  ])('keeps the same-site page %s', (next) => {
    expect(cleanNext(next)).toBe(next);
  });

  it.each([
    ['nothing', undefined],
    ['an empty value', ''],
    ['another site', 'https://evil.example/steal'],
    ['a protocol-relative address', '//evil.example/steal'],
    ['a backslash trick', '/\\evil.example/steal'],
    ['a tab trick', '/\t/evil.example'],
    ['a relative path', 'documents'],
    ['a script address', 'javascript:alert(1)'],
    ['an address over 2,000 characters', `/${'a'.repeat(2000)}`],
    ['the sign-in page', '/sign-in'],
    ['the sign-in page with a query', '/sign-in?next=/documents'],
    ['the setup page', '/setup'],
    ['the setup page written with dots', '/x/../setup'],
  ])('sends %s to /', (_, next) => {
    expect(cleanNext(next)).toBe('/');
  });

  it('keeps an address of exactly 2,000 characters', () => {
    const next = `/${'a'.repeat(1999)}`;

    expect(cleanNext(next)).toBe(next);
  });
});
