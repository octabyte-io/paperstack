# Email

PaperStack sends email for invites, password resets, checking people's email addresses, finished
exports and access tokens about to expire. Whoever runs the server sets up the mail server; in the
app, **Settings → Email** shows whether email works and sends a test email to check it.

> [!NOTE]
> Only the Owner and Admins can do this.

## See whether email is set up

Open **Settings** and pick **Email**.

- **Email is off** means nothing can be emailed yet. The page shows the kind of settings the server
  needs. Ask whoever runs the server to add your mail server (see
  [Sending email](../server/email.md#sending-email) in the Server guide), then come back here to test
  it.
- Otherwise the page shows **Send a test email** and the **Settings in use**.

Everything else in PaperStack works without email. Until it is set up, you share invite links
yourself (see [Team](team.md#invite-someone)), and someone who forgot their password asks whoever
runs the server for a reset link (see
[Locked out?](../server/email.md#locked-out-get-a-reset-link-from-the-server) in the Server guide).

## Send a test email

1. Under **Send a test email**, **Send to** already holds your own email. Type another one if you
   like.
2. Press **Send**.

**Test email sent** means the mail server took it: check that inbox, and its spam folder, in a
minute. Send too many in a short time and **Too many test emails** says how long to wait.

## When the test email fails

The page says what went wrong, at which step it stopped (**Stopped at:**), and what to try:

- **Reached the server**: PaperStack couldn't reach the mail server, or it took too long to answer.
- **Secure connection**: PaperStack and the mail server couldn't agree on encryption.
- **Signed in**: the mail server refused the username or password. Many providers, such as Gmail or
  Outlook, need an app password instead of your usual one.
- **Email accepted**: the mail server answered but refused the email, often because of the address
  it is sent from.

Each thing to try is tagged with the server setting to check, such as `SMTP_PORT`. Send these to
whoever runs the server: each step and its fix is on
[The test email fails](../server/email.md#the-test-email-fails) in the Server guide. After they
change a setting and restart PaperStack, send another test email.

## Check the settings in use

**Settings in use** lists what PaperStack read when it started, each with the server setting it comes
from: the mail **Server**, its **Security** and **Port**, the **Username**, whether a **Password** is
set (it is never shown), the **Sender** (your organization's name and the address emails come from),
whether to **Skip certificate check**, and where **Links point to**. They can't be changed here:
whoever runs the server changes them.

If **Links in emails will point somewhere else** shows, links in emails lead to another address than
the one you are using now. If that address is wrong, ask whoever runs the server to change it, or
the links in invites and reset emails won't work.
