# HTTPS and your proxy

PaperStack answers plain http on `WEB_PORT`. To reach it over HTTPS, put your own proxy in front of
it, such as Caddy, nginx or Traefik. This page covers what that proxy must send, which proxies
PaperStack trusts, and how to check that sign-in is secure.

## Signing in over http or https

Sign-in works the same way over plain http and behind your own HTTPS proxy, with no setting:

- Over plain `http://` (http://localhost:3000, or a LAN address like `http://192.168.1.20:3000`), the
  browser keeps a plain `paperstack_session` cookie.
- Behind an HTTPS proxy (for example Caddy or nginx serving `https://docs.example.com`), the cookie is
  `__Host-paperstack_session` and only travels over HTTPS.

## What your proxy must send

PaperStack learns the visitor's IP, scheme and address from your proxy's forwarded headers. Your proxy
must send:

- `X-Forwarded-For` with the visitor's IP added at the end (most proxies do this by default);
- `X-Forwarded-Proto`: `https`;
- `X-Forwarded-Host`: the address people type, such as `docs.example.com`.

PaperStack believes these headers only from a **trusted proxy**: the machine that connects to
PaperStack's web port. From anyone else it ignores them and uses what it sees itself (the caller's IP,
plain http and the `Host` header), so a visitor can't pick their own IP or pretend to be on https. It
reads `X-Forwarded-For` from the right and stops at the first address that isn't a trusted proxy, so an
entry a visitor wrote themselves is never used.

## Which proxies are trusted: `TRUSTED_PROXIES`

With no setting, PaperStack trusts localhost and the private ranges (`127.0.0.0/8, ::1, 10.0.0.0/8,
172.16.0.0/12, 192.168.0.0/16, fc00::/7`). A proxy on the same machine, in the same Docker network or
on your home network then works with no change.

Set `TRUSTED_PROXIES` in `.env` (addresses and ranges, separated by commas) when:

- **your proxy has a public address**, for example a load balancer at `203.0.113.10`: without it, every
  visitor looks like the proxy and shares one IP, and the cookie falls back to the plain http one;
- **you want to lock down a LAN or office install**: with the default, anyone on your private network
  who reaches the web port directly can still fake their IP. Naming only your proxy stops that.

```sh
TRUSTED_PROXIES=172.18.0.1
# or several:
TRUSTED_PROXIES=10.0.0.5, 203.0.113.0/24
```

Setting it replaces the default list, so name every proxy you use. A typo stops web from starting, and
the log names the bad entry. Run `docker compose up -d` after changing it.

## Proxy examples

Caddy sends all three headers by itself:

```caddyfile
docs.example.com {
	reverse_proxy localhost:3000
}
```

nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host $host;
    # At least UPLOAD_MAX_SIZE_MB (see "Upload size limit").
    client_max_body_size 100m;
}
```

Traefik (Docker labels on the `web` service) sends all three headers by itself:

```yaml
labels:
  - traefik.http.routers.paperstack.rule=Host(`docs.example.com`)
  - traefik.http.routers.paperstack.entrypoints=websecure
  - traefik.http.routers.paperstack.tls=true
  - traefik.http.services.paperstack.loadbalancer.server.port=3000
```

## Finding the address PaperStack sees

The address to trust is the one your proxy connects **from**, as PaperStack sees it, which is not
always the address you'd guess (inside Docker it is often the network's gateway, such as `172.18.0.1`).
To see it:

1. Set `TRUSTED_PROXIES` to an address nothing uses, such as `192.0.2.1`, and run `docker compose up -d`.
2. Sign in again through your proxy and open **Profile**: under **Where you're signed in**, the IP
   address of this browser is the address PaperStack sees for your proxy.
3. Set `TRUSTED_PROXIES` to that address, run `docker compose up -d`, and sign in again: the list now
   shows your own IP.

## Docker's userland proxy and rootless Docker

Docker's userland proxy (which Docker uses for connections to localhost, and for every connection when
its iptables rules are off) and rootless Docker's port forwarder both connect to PaperStack from Docker's
own address, so the visitor's real IP is lost before PaperStack sees it. If that is your setup, put a
proxy in front (on the host, or in the same Docker network) that sends `X-Forwarded-For`; otherwise every
visitor shares one IP, and with it one set of sign-in limits.

## Check your cookie is secure

Once your proxy is set up, check that sign-in over https gets the secure cookie:

1. Open PaperStack at its https address and sign in.
2. Open your browser's developer tools (F12, or right-click the page and pick **Inspect**) and find
   the site's cookies: **Application** → **Cookies** in Chrome and Edge, **Storage** → **Cookies** in
   Firefox and Safari.
3. The cookie should be `__Host-paperstack_session` with **Secure** ticked. If you see a plain
   `paperstack_session` instead, PaperStack thinks the visit came over http: your proxy isn't sending
   `X-Forwarded-Proto: https`, or it isn't a trusted proxy (see `TRUSTED_PROXIES` above).

The api also tells you: when `PUBLIC_URL` starts with `https` and a sign-in arrives over http, its log
shows one warning per run (`docker compose logs api | grep X-Forwarded-Proto`). Sign-in still works,
with the weaker cookie, so a mistake here never locks you out.

A proxy also has its own limit on how big an upload may be: see
[Upload size limit](storage.md#upload-size-limit) on the Storage page.
