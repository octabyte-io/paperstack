# Email

This page covers setting up the email PaperStack sends, what to do when the test email fails, how
people verify their email address, and how to get someone back in when email isn't set up.

## Sending email

PaperStack sends email for invites, password resets, address checks and when an export is ready or failed. Email is off until you set it
up, and everything else works without it. To turn it on, put your mail server's settings in `.env` (copy
the commented email block from the release's `env.example`), then restart: `docker compose up -d`. Settings are read
only at start, so restart after every change to `.env`.

`SMTP_HOST` is looked up from inside PaperStack's containers, so `localhost` is the api itself, not
this machine. For a mail server in another container on the same machine, attach it to
PaperStack's network (`docker network connect paperstack_default <its container>`) and use its
container name, with whatever port and `SMTP_SECURITY` it serves (often `none` on a test server).

| Setting                | What it means                                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `SMTP_HOST`            | Your mail server, such as `smtp.gmail.com`. Setting it turns email on; while it is empty, the other `SMTP_*` lines are ignored.               |
| `SMTP_SECURITY`        | `starttls` (the default, port 587), `tls` (encrypted from the start, port 465) or `none` (port 25, only for a relay inside your own network). |
| `SMTP_PORT`            | Only when your server uses an unusual port; empty means the usual port for `SMTP_SECURITY`.                                                   |
| `SMTP_USERNAME`        | Username for the mail server. Set both it and `SMTP_PASSWORD`, or neither (a relay may need none).                                            |
| `SMTP_PASSWORD`        | Password for the mail server. Never shown in logs or on any page.                                                                             |
| `SMTP_FROM_ADDRESS`    | The address emails come from, such as `docs@acme.com`: the bare address only. The sender name is your organization's name.                    |
| `SMTP_TLS_SKIP_VERIFY` | `true` accepts any certificate from the mail server. Only for a self-made certificate on a network you trust.                                 |
| `PUBLIC_URL`           | The address people use to open PaperStack, such as `https://docs.example.com`. Links in emails point here, so it is required with email.      |

If a setting is wrong or missing, the api stops at start and its log lists every problem at once
(`docker compose logs api`).

To check it works, open **Settings › Email**. It shows the settings in use and sends a test email to
the address you choose. If the test email fails, the page names the step that broke and what to try
(see [The test email fails](#the-test-email-fails)).

Tips for common providers:

- **Gmail and Google Workspace**: turn on 2-step verification, create an app password and use it as
  `SMTP_PASSWORD`, with `SMTP_HOST=smtp.gmail.com` and `SMTP_SECURITY=starttls`.
- **iCloud and Outlook.com** also need an app password instead of your usual one.
- **Microsoft 365** is retiring basic SMTP sign-in with a username and password, so you may need a mail
  relay or a transactional email provider instead.
- **Port and security must match**: port 465 means `tls` and port 587 means `starttls`. A mismatch is
  the top cause of "wrong version number" errors and time-outs.
- **A self-made certificate** on your mail server needs `SMTP_TLS_SKIP_VERIFY=true`.

## The test email fails

**Settings › Email** names the step of the send that broke, with things to try, each tagged with the
`.env` setting to check:

- **Reached the server**: PaperStack couldn't connect, or got no answer in time. Check `SMTP_HOST` and
  `SMTP_PORT`, and that port and security match (465 means `tls`, 587 means `starttls`). Some hosting
  companies and firewalls block outgoing mail ports.
- **Secure connection**: PaperStack and the mail server couldn't agree on encryption. Match
  `SMTP_SECURITY` to the port; a self-made certificate needs `SMTP_TLS_SKIP_VERIFY=true`.
- **Signed in**: the mail server refused the username or password. Check `SMTP_USERNAME` and
  `SMTP_PASSWORD`; Gmail, Outlook and iCloud need an app password.
- **Email accepted**: the mail server answered but refused the email. `SMTP_FROM_ADDRESS` must be an
  address your provider lets you send from, and the server may need a username and password.

Restart after changing `.env` (`docker compose up -d`). When no step is named, the full error is in the
api log:

```sh
docker compose logs api
```

## Verifying your email

PaperStack asks each person to verify their email address by opening a link sent to it. Teammates are
verified when they accept their invite, so only the owner made at setup starts out not verified.

Until the owner verifies, a slim strip under the top bar and an amber dot on their avatar remind them.
Nothing is locked: every page works the same either way.

To verify:

1. Set up email in **Settings › Email**. Until then, the strip offers **Send verify email**; pressing
   it changes the strip to **Email isn't set up yet**, with **Set up email**, which takes you there.
2. Press **Send verify email**. It's on the strip, in the avatar menu, and on your **Profile** under
   **Email address**.
3. Open the email "Verify your email for PaperStack" and press **Verify email address**. The link
   works once and expires in 3 days. Sending again replaces the old link.

Not ready yet? **Remind me later** hides the strip for 3 days in that browser. The avatar dot stays
until you verify. A completed password reset also verifies you.

**Typed your email wrong at setup?** You can't change it yet; that comes in a later version. Nothing is
locked, so press **Remind me later** and keep working. If you forget your password, the command in
[Locked out?](#locked-out-get-a-reset-link-from-the-server) works whatever address you typed.

## Locked out? Get a reset link from the server

If a user forgets their password and email isn't set up (or you are the owner and locked yourself
out), whoever runs the server can make them a reset link:

```sh
docker compose exec api paperstack reset-password owner@example.com
```

If the api isn't running, use `docker compose run --rm api paperstack reset-password owner@example.com`
instead. The command prints the link in your terminal only, never in the api's log:

```
Reset link for owner@example.com (works once, for 1 hour):
https://docs.example.com/reset-password#k3Jx...
```

Open it (or send it to the user) to choose a new password. It works exactly like a link from a reset
email: once, for 1 hour, and a newer link (from the command or from **Forgot password?**) replaces it.
When it is used, every session of that user ends and, if email is set up, they get a "password was
changed" email. Making the link changes nothing else: the password stays the same until the link is
used, and no email is sent. The email ignores case, and any user can get one, owner or not.

- **`PUBLIC_URL` isn't set**: the link starts with `http://localhost:3000`, followed by a note. If you
  open PaperStack on another address, put that address in front of `/reset-password#…` instead.
- **"No user with the email x@y.com."**: no user has that email; check for a typo.
- **"x@y.com is deactivated, so a reset link wouldn't let them in. Reactivate them first."**:
  reactivate them on the Team page, then run the command again.

Both errors end the command with a non-zero exit code.
