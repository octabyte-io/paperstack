# Security

This page covers the secrets key, the limits that stop floods and password guessing, and how long the
audit log is kept. It ends with what PaperStack protects, in plain words.

## The secrets key

Plugins keep their secrets, such as an API key for an outside service, locked in the database with
the **secrets key**: the `SECRETS_KEY` in `.env`, exactly 64 hex characters. Make it once with:

```sh
openssl rand -hex 32
```

The api, the worker and `paperstack` won't start without it: a missing or malformed key stops
them at start with a settings error saying how to make one. PaperStack never makes a key for you and
never writes it to a log.

- **Back the key up apart from the database**, for example in a password manager. A stolen database
  backup is then no use for reading plugin secrets. What else to keep apart from your backups is on
  the [Backups](backups.md#keep-these-apart-from-your-backups) page.
- **Losing the key loses only the plugin secrets.** Documents, users and every other setting are
  fine; Admins enter the plugins' secrets again.
- **Keep a retired key as long as the backups made under it.** To restore such a backup, put that key
  in `SECRETS_PREVIOUS_KEYS` (older keys separated by commas) next to the current `SECRETS_KEY`.
- **Every api and worker container needs the same key.** With `compose.yaml` both read it from the one
  `.env`.
- **Secrets stay out of logs, but a plugin can still send its own.** PaperStack shows `[secret]` in
  place of a plugin's secrets in everything it writes about the plugin's runs (its log lines, a failed
  try's error and stack), and never puts them in events, job data or Valkey. It can't stop a plugin's
  own code from sending a secret it was given elsewhere, so install only plugins you trust with it.

If the key doesn't fit some stored secrets (say, a restored database with a different `.env`), the
api still starts, and its log says once how many secrets it can't read, naming no secret and no key.
Admins see those secrets as "Can't be read, enter it again".

**Changing the key** (for example after it leaked), while PaperStack keeps running:

1. In `.env`, move the old key to `SECRETS_PREVIOUS_KEYS` and set a new `SECRETS_KEY` (made as
   above), then restart: `docker compose up -d`. Secrets saved under the old key still work, and every
   new one is locked with the new key.
2. Lock the stored secrets again under the new key:

   ```sh
   docker compose exec api paperstack reencrypt-secrets
   ```

   It prints what it did, such as `re-encrypted 40, already current 12, can’t be read 0`. It leaves alone
   any secret saved while it runs, is safe to run again, and records nothing in the audit log.

3. Once no backup made under the old key is left, take it out of `SECRETS_PREVIOUS_KEYS` and restart.

## Flood limits

So that no one account, runaway script or visitor can flood PaperStack with requests, the api lets
only so many through a minute. Only the extra requests are refused, with "Too many requests" and how
long to wait; nobody is paused, and the next request goes through as soon as there is room again. Four
settings in `.env` change the numbers:

| Setting                            | Default | Counts                                                                     |
| ---------------------------------- | ------- | -------------------------------------------------------------------------- |
| `RATE_LIMIT_PER_MINUTE`            | 1000    | requests per signed-in user, beyond uploads and searches                   |
| `RATE_LIMIT_UPLOADS_PER_MINUTE`    | 100     | uploads per signed-in user; up to 10 times this (1,000) go through at once |
| `RATE_LIMIT_SEARCH_PER_MINUTE`     | 120     | searches per signed-in user                                                |
| `RATE_LIMIT_SIGNED_OUT_PER_MINUTE` | 300     | requests per IP address from visitors who aren't signed in                 |

Each is a whole number, 0 or more; `0` turns just that limit off, and empty means the default. Anything
else stops the api at start with a settings error naming the setting. Each request counts once: an
upload only as an upload, a search only as a search. Signed-in people are counted per person, never per
IP, and the sign-in limits ("Too many tries") stay on whatever these say. Refused requests are logged as
a warning, once each time someone runs out:

```sh
docker compose logs api | grep "Flood limit"
```

A whole office behind one IP address shares the signed-out limit (the sign-in page, links from emails).
If people there see "Too many requests" before they sign in, raise `RATE_LIMIT_SIGNED_OUT_PER_MINUTE`,
or set it to `0`.

## The sign-in brake: "Too many tries"

To make guessing passwords very slow, PaperStack pauses sign-in for 15 minutes:

- for one email, after 5 wrong passwords within 15 minutes;
- for one IP address, after 30 sign-in tries within 15 minutes.

Setup is paused the same way for one IP address after 10 tries within 15 minutes.

It is a pause, never a lockout. The counts are kept in Valkey, so a pause still holds after the api
restarts or is updated. If you are paused by mistake, get back in one of two ways:

- wait 15 minutes, then sign in again;
- or, when your email is paused, get a reset link with `paperstack reset-password` (see
  [Locked out? Get a reset link from the server](email.md#locked-out-get-a-reset-link-from-the-server)):
  setting a new password lifts that email's pause.

There is no unlock command. Don't empty Valkey to lift a pause: that also drops the jobs waiting in
the queue, such as thumbnails still to make. If Valkey is down, each api counts in its own memory
until Valkey is back, so the pause still works. Each pause is logged as a warning naming the user by id
(for an email pause; "an unknown address" when no user has the email), never the email, the IP address
or the password, so you can spot someone guessing:

```sh
docker compose logs api | grep "paused"
```

## Keeping the audit log

The audit log (Settings → Audit log) keeps every entry forever by default. To keep only the last so
many days, set `AUDIT_LOG_KEEP_DAYS` in `.env` to a whole number of days, 1 or more (for example
`AUDIT_LOG_KEEP_DAYS=365`). Empty means forever. Anything else, such as `0`, a negative number or text,
stops the api at start with a settings error naming the setting, so a typo can't wipe the log. There
is no setting for this in the organization's Settings: only whoever runs the server can shorten it.

Once when the api starts and then once a day, the api deletes the entries older than that, and writes
how many it removed to its log (never to the audit log itself). A deleted entry can't come back.

```sh
docker compose logs api | grep "audit entries older than"
```

Each change to a document also saves an event, which the worker hands to what reacts to it (search
text, thumbnails). Events are not kept with the audit log: the same daily clean-up deletes an event 30
days after the worker finished it, whatever `AUDIT_LOG_KEEP_DAYS` says, and never one it still has to
deliver. The entry stays and says its event is no longer kept. There is no setting for this.

```sh
docker compose logs api | grep "finished events older than"
```

Plugin job runs that finished, finished with failures, failed or were stopped are deleted by the same
daily clean-up 30 days after they ended, with their failed items. A run still waiting or running is
never deleted. There is no setting for this.

```sh
docker compose logs api | grep "plugin job runs that ended more than"
```

Access tokens that ended (expired or revoked) stay greyed in the lists for 30 days; then the same
daily clean-up deletes them. Their audit entries stay and still name the token. While email is set
up, each person also gets one email 7 days before a token of theirs expires (only for tokens made
for longer than 7 days), so they can make a new one in time. There is no setting for either.

```sh
docker compose logs api | grep "access tokens that ended"
```

## What PaperStack protects

In plain words, this is what PaperStack does to keep your documents safe. Each point is proven by
PaperStack's own tests before every release.

- **Only the people you let in see a document.** Every request is checked against the person's role
  and their access to the folder or document, on the server, never only in the browser. A "Limited"
  folder or document is seen only by the people named on it, and the Owner and Admins.
- **Passwords are never kept as written.** They are stored scrambled with a slow, salted method, a
  common password is refused, and the [sign-in brake](#the-sign-in-brake-too-many-tries) makes
  guessing very slow.
- **Sign-in stays in the browser it was made in.** The session cookie can't be read by the page's
  scripts and, behind HTTPS, only travels over HTTPS; see
  [HTTPS and your proxy](https-and-proxy.md#check-your-cookie-is-secure).
- **Only `web` is open to the network.** The api, the database and the queue are reachable only
  inside Docker, and the api believes forwarded headers only from your
  [trusted proxies](https-and-proxy.md#which-proxies-are-trusted-trusted_proxies).
- **A file is judged by its bytes, never by its name**, and downloads are always saved, never opened
  in the browser; see [Allowed file types](storage.md#allowed-file-types).
- **Plugins get only what you approve.** A plugin can use only the scopes an Owner or Admin approved,
  its secrets are locked with the [secrets key](#the-secrets-key), its data lives in its own
  database schema, and a plugin that isn't official shows its screens sandboxed; see
  [Plugins](plugins.md#trusting-plugins-official-and-sandboxed).
- **Who did what is written down.** Changes are kept in the audit log, as long as you
  [choose](#keeping-the-audit-log).

Some weaknesses are kept on purpose, each with the reason it is accepted. They are listed in the
"Known trade-offs" part of PaperStack's security checks: see
[Known trade-offs](../../security-checks.md#known-trade-offs).
