import { describe, expect, it } from 'vitest';
import { countedIp } from './ip-count-key.js';

describe('how counts key a visitor IP', () => {
  it('keys an IPv4 address as it is', () => {
    expect(countedIp('203.0.113.7')).toBe('203.0.113.7');
  });

  it('keys an IPv4 address mapped into IPv6 as plain IPv4', () => {
    expect(countedIp('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(countedIp('::ffff:cb00:7107')).toBe('203.0.113.7');
  });

  it('keys an IPv6 address by its /64, however it is written', () => {
    const key = '2001:db8:aa:bb::/64';

    expect(countedIp('2001:db8:aa:bb::1')).toBe(key);
    expect(countedIp('2001:DB8:AA:BB:1234:5678:9abc:def0')).toBe(key);
    expect(countedIp('2001:0db8:00aa:00bb:0:0:0:2%eth0')).toBe(key);
    expect(countedIp('2001:db8:aa:bc::1')).not.toBe(key);
  });

  it('keys a missing address or anything that is not an IP as one shared unknown', () => {
    expect(countedIp(undefined)).toBe('unknown');
    expect(countedIp('unknown')).toBe('unknown');
    expect(countedIp('pick-me')).toBe('unknown');
    expect(countedIp('203.0.113.300')).toBe('unknown');
  });
});
