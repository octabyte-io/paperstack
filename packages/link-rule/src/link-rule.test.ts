import { describe, expect, it } from 'vitest';
import { linkRule } from './link-rule.js';

const plain = 'Enter a web address starting with http:// or https://, like https://example.com.';
const tooLong = 'This link is too long (max 2,000 characters).';

/** What the rule makes of `typed`: the full address, or its message. */
function judge(typed: string): { saved: string } | { refused: string } {
  const read = linkRule.safeParse(typed);
  return read.success ? { saved: read.data } : { refused: read.error.issues[0]?.message ?? '' };
}

/** An address without its scheme, `length` characters long, so a link reaches an exact length. */
const addressOf = (length: number) => `acme.com/${'a'.repeat(length - 'acme.com/'.length)}`;

describe('the link rule', () => {
  it.each([
    ['  https://acme.com/docs  ', 'https://acme.com/docs'],
    ['acme.com', 'https://acme.com'],
    [' acme.com/portal ', 'https://acme.com/portal'],
    ['acme.com:8080/docs?page=2#top', 'https://acme.com:8080/docs?page=2#top'],
    ['HTTPS://Acme.com', 'HTTPS://Acme.com'],
    ['http://intranet/hr', 'http://intranet/hr'],
    ['http://intranet.local', 'http://intranet.local'],
    ['http://192.168.1.10', 'http://192.168.1.10'],
    ['https://example.com/a%20b', 'https://example.com/a%20b'],
    [addressOf(2000 - 'https://'.length), `https://${addressOf(2000 - 'https://'.length)}`],
  ])('saves %j as %j', (typed, saved) => {
    expect(judge(typed)).toEqual({ saved });
  });

  it.each([
    'intranet/hr',
    'htp:/x',
    'mailto:a@b.com',
    'ftp:',
    'ftp://files.acme.com',
    'file:',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'http://',
    'http:/acme.com',
    'https://acme .com',
    'acme .com',
    '//acme.com',
    '',
  ])('refuses %j with the plain message', (typed) => {
    expect(judge(typed)).toEqual({ refused: plain });
  });

  it('refuses an address over 2,000 characters, counted after https:// is added', () => {
    expect(judge(addressOf(2001 - 'https://'.length))).toEqual({ refused: tooLong });
    expect(judge(`http://${addressOf(2001 - 'http://'.length)}`)).toEqual({ refused: tooLong });
  });
});
