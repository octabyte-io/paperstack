# Getting started

Your first day with PaperStack: joining your team, confirming your email, signing in, finding your way
around the screen and picking light or dark mode.

## Join your team with an invite

You join PaperStack when the Owner or an Admin invites you. The invite comes as an email, or as a link
they send you some other way, such as in a chat message.

1. Open the link. The page says **Join** and your organization's name, for example **Join Acme Inc.**
2. Your email is already filled in: it is the one you were invited with, and you will sign in with it.
3. Type **Your name**, as your team should see it, and a **Password**. It needs at least 12
   characters and must not be your email. A short sentence works well.
4. Press **Join** (the button names your organization). You land on your team's documents, with a
   **Welcome to the team** card at the top. Close it with its ×; it doesn't come back.

An invite link works for 7 days. If the page says **This invite link no longer works**, it has
lapsed, been cancelled or been replaced by a newer one: ask the person who invited you for a new one.
If it says **You're already on the team**, just sign in.

## Confirm your email

Joining from an invite email already shows the address is yours. Otherwise a strip under the top bar
says **Verify your email address**, and your avatar carries a small amber dot.

1. Press **Send verify email**. The strip changes to **Check your inbox** (or, while the Owner hasn't
   set up email yet, to **Email isn't set up yet**).
2. Open the email from PaperStack and click its link. The page says **Your email is verified.**

The link works once and lapses after 3 days; **Send again** sends a fresh one. **Remind me later** hides
the strip for 3 days in this browser; you can still send the email from the avatar menu or your
[Profile](profile.md).

Nothing is blocked while your email isn't verified. It only matters for emails such as password
resets, which then reach you. If the strip says **Email isn't set up yet**, PaperStack can't send email
at all yet: the Owner or an Admin sets it up (see [Email](email.md)).

## Sign in

Open PaperStack's address in your browser, type your email and password, and press **Sign in**.

You stay signed in in that browser for 14 days after you last used it, and for at most 30 days, then
you sign in again. To sign out, open your avatar menu (top right) and choose **Sign out**. If an upload
is still running, PaperStack asks first, because signing out stops it.

After several wrong passwords in a row, PaperStack stops taking tries for a while and says **Too many
tries**. Wait a few minutes and try again, or reset your password.

## Reset a forgotten password

1. On the sign-in page, press **Forgot password?**
2. Type the email you sign in with and press **Send reset link**.
3. Open the email and click its link, then choose a new password and press **Save new password**.

The link works once, for 1 hour; asking again replaces the older link. The page says **Check your
email** whether or not that email belongs to anyone, so it never tells strangers who uses PaperStack.
Nothing after a few minutes? Check your spam folder, or press **send it again**.

If the page says **Email isn't set up here**, PaperStack can't send email. Ask whoever runs PaperStack
for a reset link; they make one on the server (see
[Locked out?](../server/email.md#locked-out-get-a-reset-link-from-the-server) in the Server guide).

Resetting your password signs you out of every other browser and ends your access tokens.

## Find your way around

PaperStack looks like most file and document apps: a bar along the top, a list on the left and your
documents in the middle.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/getting-started/main-window.dark.png">
  <img alt="PaperStack with the top bar, the sidebar with tags and folders, and the documents in the middle" src="images/getting-started/main-window.light.png">
</picture>

- **The top bar** shows your organization's name and logo, the search box (**Search documents**; press
  `/` anywhere to jump into it) and your avatar.
- **The sidebar** on the left has **Documents** (everything at the top, outside any folder),
  **Tags** with your most-used tags under it, and your folder tree. At its bottom are **Trash**, and
  for the Owner and Admins **Team** and **Settings**. You only see what your role may open: a Viewer
  has no Trash, for example. On a phone, the ☰ button opens the sidebar.
- **The middle** shows the documents and folders of the place you opened, newest first, with their
  **Title**, **Type**, **Size**, **Uploaded by** and **Uploaded** date. Click a row to open its details.
- **Panels** float in from the right, such as a document's details panel or **Who has access**. Close
  them with their × or Esc.
- **The upload panel** sits in the bottom-right corner while files upload (see
  [Uploading and versions](uploading.md)), and the export tray beside it while an export builds (see
  [Exporting documents](exporting.md)).

Your avatar menu holds **Profile**, **Change password**, **User guide** (this guide), **API docs**
(for people writing scripts), **About PaperStack**, the theme switch and **Sign out**. **About
PaperStack** shows which version of PaperStack you are using and its license.

## Pick light or dark mode

Open your avatar menu and pick one of the three buttons of the theme switch: **System** (follow your
computer's setting, the default), **Light** or **Dark**. PaperStack remembers your choice in this
browser. On the sign-in page the same switch sits in the top-right corner.
