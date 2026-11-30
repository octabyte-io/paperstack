# Setting up PaperStack the first time

A new PaperStack is empty: it has no organization and nobody can sign in yet. Setup makes your
organization and its first account. Whoever sets it up becomes the **Owner**, the one person who can
do everything and whom nobody can change or remove. It is done once, in the browser, and takes a
minute.

This page picks up where the Server guide's Install page ends: PaperStack is running and you have
its address.

## Open the setup page

Open PaperStack's address in your browser. Until setup is done, every page sends you to the setup
page: **Welcome to your new PaperStack** on one side, the **Set up PaperStack** form on the other.

## Get the setup code

The setup code proves you are the one running this server, so a stranger who finds the address
can't claim it. It looks like `K7QM-3XRP` and is written in the server's log each time PaperStack
starts. Whoever runs the server reads it there (see
[Setup and the setup code](../server/install.md#setup-and-the-setup-code) in the Server guide).

The code changes every time the server restarts before setup is done: always use the newest one. It
ignores capitals, spaces and dashes, so `k7qm 3xrp` works too.

## Fill in the setup form

Every part of the form is needed.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/first-time-setup/setup-form.dark.png">
  <img alt="The setup page: a short guide on the left, and the setup form filled in on the right" src="images/first-time-setup/setup-form.light.png">
</picture>

1. Under **Security**, type the **Setup code**.
2. Under **Organization**, type the **Organization name**: your company, team, family or household,
   such as "Acme Inc.". Everyone sees it in the top bar. You can change it later.
3. Under **Owner account**, type **Your name**, your **Email** (you sign in with it) and a
   **Password**. The password needs 12 to 128 characters, must not be a common password, your email
   or your organization's name. A short sentence works well.
4. Press **Create organization**.

The page says **You're all set**, naming your organization and you as its owner. Press **Continue**:
the sign-in page opens with your email filled in. Type your password and press **Sign in**.

Check your email before you press **Create organization**: it can't be changed later in the app.

## When setup doesn't finish

Nothing is saved until setup works, and what you typed stays in the form.

- **"That code doesn't match"** under the setup code: the code is wrong or old. Get the newest one
  from the server's log and try again.
- **A message under another field**, such as a password that is too short: fix that field and press
  **Create organization** again. A note at the top says how many fields need fixing.
- **Setup didn't finish**: PaperStack's server had a problem or didn't answer. Wait a moment and try
  again. After too many tries in a row, it says how long to wait.
- **Setup was already completed on this server**: someone finished setup while you were filling in
  the form. Press **Go to PaperStack** and sign in with that account.

Once setup is done, the setup page never comes back, not even after a restart or an update. Whoever
runs the server can also set up from there, without a browser and without a code; the result is the
same.

## What to do next

You land on your organization's documents, empty for now. A good first hour as the Owner:

1. **Turn on email**, so invites and password resets can be sent: see [Email](email.md). Until
   then, a strip under the top bar reminds you to verify your email address; pressing its **Send
   verify email** changes it to **Email isn't set up yet**, with **Set up email**.
2. **Verify your email** once email works (see
   [Getting started](getting-started.md#confirm-your-email)).
3. **Add your logo** and pick the default level for everyone in
   [Organization settings](organization-settings.md).
4. **Turn on OCR**, so scans can be searched by their words, and **AI** if you want suggestions:
   see [Plugins](plugins.md).
5. **Add custom fields**, such as "Invoice Number" or "Due Date", in
   [Managing custom fields](managing-custom-fields.md).
6. **Invite your team** on the [Team](team.md) page.

Then make your first folders and upload your documents (see [Folders](folders.md) and
[Uploading and versions](uploading.md)).
