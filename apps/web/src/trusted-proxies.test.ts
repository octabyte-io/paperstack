import { describe, expect, it } from 'vitest';
import { readTrustedProxies } from './trusted-proxies';

function trusts(list: string | undefined, address: string): boolean {
  const read = readTrustedProxies(list);
  if (!read.ok) throw new Error(read.problem);
  return read.trusts(address);
}

describe('the trusted proxies', () => {
  it('are localhost and the private ranges when the setting is missing or empty', () => {
    for (const address of [
      '127.0.0.1',
      '127.9.9.9',
      '::1',
      '10.0.0.5',
      '172.18.0.1',
      '192.168.1.2',
    ]) {
      expect(trusts(undefined, address)).toBe(true);
    }
    expect(trusts(undefined, 'fd12:3456::1')).toBe(true);
    expect(trusts('  ', '172.18.0.1')).toBe(true);
    for (const address of ['203.0.113.7', '172.32.0.1', '2001:db8::1', '::2']) {
      expect(trusts(undefined, address)).toBe(false);
    }
  });

  it('are exactly the listed addresses and ranges when set, replacing the default', () => {
    const list = '10.0.0.5, 203.0.113.0/24,2001:db8::/32';

    expect(trusts(list, '10.0.0.5')).toBe(true);
    expect(trusts(list, '203.0.113.200')).toBe(true);
    expect(trusts(list, '2001:db8:1::9')).toBe(true);
    expect(trusts(list, '10.0.0.6')).toBe(false);
    expect(trusts(list, '127.0.0.1')).toBe(false);
    expect(trusts(list, '192.168.1.2')).toBe(false);
  });

  it('match an IPv4 peer written the IPv6 way', () => {
    expect(trusts('172.18.0.1', '::ffff:172.18.0.1')).toBe(true);
    expect(trusts(undefined, '::ffff:10.1.2.3')).toBe(true);
    expect(trusts(undefined, '::ffff:203.0.113.7')).toBe(false);
  });

  it('never match something that is not an address', () => {
    expect(trusts(undefined, 'unknown')).toBe(false);
    expect(trusts(undefined, '')).toBe(false);
  });

  it('refuse a bad entry, naming it', () => {
    for (const bad of [
      '10.0.0.300',
      'proxy.lan',
      '10.0.0.0/33',
      '::/129',
      '10.0.0.0/',
      '10.0.0.0/8/1',
    ]) {
      expect(readTrustedProxies(`127.0.0.1, ${bad}`)).toEqual({
        ok: false,
        problem: `"${bad}" is not an IP address or range`,
      });
    }
  });
});
