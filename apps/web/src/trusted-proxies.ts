import { BlockList, isIP } from 'node:net';

/** Who web believes when no `TRUSTED_PROXIES` is set: localhost and the private ranges. */
const defaultList = '127.0.0.0/8, ::1, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fc00::/7';

/** Whether an address is one of the proxies web believes (an IPv4 peer written as `::ffff:…` included). */
export type TrustsProxy = (address: string) => boolean;

/** Adds one `address` or `address/prefix` entry to `list`; false when it is neither. */
function addEntry(list: BlockList, entry: string): boolean {
  const [address = '', prefix, ...rest] = entry.split('/');
  const version = isIP(address);
  if (version === 0 || rest.length > 0) return false;
  const type = version === 4 ? 'ipv4' : 'ipv6';
  if (prefix === undefined) {
    list.addAddress(address, type);
    return true;
  }
  const bits = Number(prefix);
  if (!/^\d+$/.test(prefix) || bits > (version === 4 ? 32 : 128)) return false;
  list.addSubnet(address, bits, type);
  return true;
}

/**
 * Reads the `TRUSTED_PROXIES` setting: a comma-separated list of addresses and ranges, which
 * replaces the default when set. Answers who it trusts, or the first bad entry.
 */
export function readTrustedProxies(
  setting: string | undefined,
): { ok: true; trusts: TrustsProxy } | { ok: false; problem: string } {
  const entries = (setting?.trim() ? setting : defaultList)
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const list = new BlockList();
  for (const entry of entries) {
    if (!addEntry(list, entry))
      return { ok: false, problem: `"${entry}" is not an IP address or range` };
  }
  return {
    ok: true,
    trusts: (address) => {
      const version = isIP(address);
      if (version === 0) return false;
      try {
        return list.check(address, version === 4 ? 'ipv4' : 'ipv6');
      } catch {
        // An address Node can't check, such as an IPv6 one with a zone, is never a trusted proxy.
        return false;
      }
    },
  };
}
