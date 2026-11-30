# One address: web forwards `/api` to the api

The browser only ever talks to web. Web forwards every request under `/api/...` to the api over the private network, and the api's port is not exposed in the install. We chose this so login cookies stay same-site: no cross-origin rules, no cookies shared across two addresses, and CSRF protection stays simple. HTTPS comes from the self-hoster's own reverse proxy placed in front of the single web port.

## Considered Options

- **Browser calls the api directly** on its own port or subdomain: needs CORS and cross-address cookies, which are fiddly and easy to get wrong.
- **A bundled reverse proxy container** (e.g. Caddy) in front of both: also one address and gives automatic HTTPS, but adds a container to ship and patch, and most self-hosters already run their own proxy.

## Consequences

- Forwarding is a small piece of web code that reads the api's internal address from a setting when the container starts, not Next.js's config rewrites, which fix the target at build time. One published image works in any setup.
- Server-side rendering in web calls the api directly on the private network, passing the visitor's cookie, instead of going back out through the public address.
- The api owns the whole `/api` path (business routes under `/api/v1`); web never uses a page path starting with `/api`.
- The api sees web as the caller, so anything needing the visitor's real IP or the original scheme (rate limiting, secure cookies) must read the forwarded-request headers. Web decides which of those headers to believe and hands the api one clean visitor IP, scheme and host (see the ADR on web deciding who the visitor is from a trusted-proxy list).
