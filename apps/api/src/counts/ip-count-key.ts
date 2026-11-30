import { isIPv4, isIPv6 } from 'node:net';

/** The key of anything that isn't a valid IP. */
const unknown = 'unknown';

/** The eight 16-bit groups of a valid IPv6 address, an embedded IPv4 tail included. */
function groupsOf(ipv6: string): number[] {
  const [head = '', tail] = ipv6.split('::');
  const part = (text: string) =>
    text === ''
      ? []
      : text.split(':').flatMap((group) => {
          if (!isIPv4(group)) return [parseInt(group, 16)];
          const [a = 0, b = 0, c = 0, d = 0] = group.split('.').map(Number);
          return [a * 256 + b, c * 256 + d];
        });
  const front = part(head);
  const back = tail === undefined ? [] : part(tail);
  return [...front, ...Array<number>(8 - front.length - back.length).fill(0), ...back];
}

/**
 * The key counts count the tries of the IP `ip` (Express's `request.ip`, which may be missing or
 * junk) under: IPv4 as is, `::ffff:a.b.c.d` as plain IPv4, IPv6 by its /64 (one home or office
 * changes the rest at will), and anything that isn't a valid IP as one shared `unknown`, so junk
 * text never earns a fresh count. Never logged (ADR 0130).
 */
export function countedIp(ip: string | undefined): string {
  if (ip === undefined) return unknown;
  if (isIPv4(ip)) return ip;
  const address = ip.split('%')[0] ?? '';
  if (!isIPv6(address)) return unknown;
  const groups = groupsOf(address.toLowerCase());
  const mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (mapped) {
    const [high = 0, low = 0] = groups.slice(6);
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
  }
  const prefix = groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(':');
  return `${prefix}::/64`;
}
