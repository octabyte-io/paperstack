# Your profile

Your profile is your own page: who you are in PaperStack, your email, where you are signed in and your
access tokens. Open it with **Profile** in your avatar menu (top right).

## See who you are signed in as

**About you** shows your name, your email and your role. They can't be changed on this page. The
Owner and Admins change roles on the [Team](team.md) page.

## Verify your email address

**Email address** shows your email with a **Verified** or **Not verified** badge. While it isn't
verified, press **Send verify email** there and click the link in the email (see
[Getting started](getting-started.md#confirm-your-email)). PaperStack sends your password resets to
this address.

## Change your password

1. Open your avatar menu and choose **Change password**.
2. Type your **Current password**, then the new one. It needs at least 12 characters, must not be your
   email and must differ from your current one; a checklist ticks each rule as you type.
3. Press **Change**.

A note says **Password changed. Other devices were signed out.** You stay signed in in this browser.
Your access tokens keep working. Forgot your current password? Sign out and use **Forgot password?**
on the sign-in page (see [Getting started](getting-started.md#reset-a-forgotten-password)).

## See where you are signed in

**Where you're signed in** lists every browser you are signed in on: the browser and computer, its
address, when it first signed in and when it was last active. The one you are using is marked **This
browser**. Look for any you don't recognize.

## Sign out another browser

Press **Sign out** on that browser's row, or **Sign out all other browsers** to sign out every one but
this. PaperStack asks first. That browser has to sign in again the next time it is used. To sign out of
this browser, use **Sign out** in your avatar menu.

## Make an access token

An access token lets a script call PaperStack's API as you, without signing in, such as a backup
script that downloads new documents every night. It can only ever do what you may do yourself, and
only what its scopes allow. Treat it like a password. Any role may make one.

1. Under **Access tokens**, press **Make token**.
2. Give it a **Name** that says what it is for, such as "Backup script".
3. Tick its **Scopes**: what scripts may do with it, such as **See and download documents** or
   **Upload, change and delete documents**. A scope your role doesn't allow is greyed out.
4. Pick when it expires: 7, 30, 60 or 90 days, 1 year, or a **Custom date** at most a year away.
5. Type your **Current password**, to make sure it's you, and press **Make token**.

PaperStack shows the token **only once**: press **Copy** and keep it somewhere safe, such as a password
manager. PaperStack keeps only a short hint of it. **Try it** shows an example call with the token, for
whoever writes the script; how to use the API is in the Developer guide and in **API docs** in your
avatar menu.

## Look after your access tokens

The list under **Access tokens** shows each token's name, scopes, when it was last used and when it
expires, with **Ending soon** in its last 7 days. Click a token to see its details: its hint, when it
was made, when and from where it was last used, and what it may do.

- **Rename** it in its details.
- **Revoke** it when a script no longer needs it, or if it may have leaked: scripts using it are
  refused at once, and this can't be undone.

Scopes and expiry can't change: make a new token instead. An ended token leaves the list 30 days after
it ended. A token also ends when your password is reset or you are deactivated. The Owner and Admins
can see and revoke everyone's tokens (see [Organization access tokens](organization-access-tokens.md)).

## Find your exports

**Exports** has **Your exports**, which opens the list of ZIPs you exported. Each is kept 7 days after
it is ready, and only you can download yours (see [Exporting documents](exporting.md)).
