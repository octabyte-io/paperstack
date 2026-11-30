# Web decides who the visitor is from a trusted-proxy list

Web is the front door (see the ADR on web forwarding `/api`), so web alone decides who the visitor is. It believes `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host` only when the hop in front of it is a trusted proxy, reading `X-Forwarded-For` from the right past trusted hops only; from anyone else it ignores those headers and uses its own connection (the caller's address, its own scheme and `Host`). It then hands the api one clean visitor IP, scheme and host, on both the `/api` forwarding and its own server-side calls, and the api simply believes web, which is the only thing that can reach the api's port. The trusted proxies come from the `TRUSTED_PROXIES` setting on web: a comma-separated list of addresses and ranges that replaces the default when set. The default stays localhost and private ranges (`127.0.0.0/8, ::1, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fc00::/7`), so installs behind a local HTTPS proxy keep their secure cookie and real visitor IPs with no change.

Before this, web passed on whatever forwarded headers arrived and the api trusted every localhost and private hop in the chain. A visitor whose hop in front of web was private but did not write down the real address (someone on the LAN reaching web directly, Docker's userland proxy, rootless Docker, a proxy passing the header through) could pick their own IP, even junk text, defeating every per-IP limit; a proxy on a public address made every visitor share its IP.

## Considered Options

- **Keep the api's `loopback, uniquelocal` rule**: no setting, but faking stays open and a public-address proxy can't be named.
- **A trusted-proxy setting on the api**: the api would also have to trust web, whose address inside Docker isn't known in advance; checking where the caller is actually seen is simpler.
- **Trust nobody by default**: no faking out of the box, but every install behind an HTTPS proxy would silently lose the `__Host-` cookie and real visitor IPs, and one guesser could trip the sign-in brake for everyone.

## Consequences

- The IP, the scheme and the host follow the same rule; a faked scheme from an untrusted caller is ignored.
- A bad entry in `TRUSTED_PROXIES` stops web from starting, naming the entry.
- A forwarded value that isn't a valid IP becomes one shared `unknown` key for counting and is logged as `unknown`.
- Every per-IP count, the existing brakes included, groups IPv6 addresses by /64 and counts an IPv4-mapped address (`::ffff:1.2.3.4`) as plain IPv4; logs keep the full address. The brakes' numbers don't change.
- With the default, a visitor on a private address can still fake their IP; self-hosters who care name only their proxy. The install docs say what the proxy must send, when to set `TRUSTED_PROXIES`, and warn that Docker's userland proxy and rootless Docker lose the visitor's address unless a proxy sits in front.
