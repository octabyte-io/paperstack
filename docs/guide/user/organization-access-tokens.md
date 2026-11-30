# Organization access tokens

People make access tokens on their own [Profile](profile.md#make-an-access-token), so a script can
call PaperStack's API as them, such as a backup script that downloads new documents every night.
**Settings → Access tokens** shows every token in the organization, whoever made it, so you can see
what each one did and stop one at once. You never see the tokens themselves, only their names and a
short hint.

> [!NOTE]
> Only the Owner and Admins can do this.

## See every token

Open **Settings** and pick **Access tokens**. The newest tokens come first, grouped by the person who
made them, each with its **Name**, **Scopes**, when it was **Made**, when it was **Last used** and
when it **Expires**. A token that ended, because it expired or was revoked, stays greyed in the list
for 30 days. **Show more** at the bottom loads more.

Click a token to see its details in a panel on the right: whose it is, its hint, when it was made,
when and from where it was last used, and what it may do.

## See one person's tokens

Pick them in the **Person** menu above the list (type in **Find a person…** to find them). On the
[Team](team.md) page, **See their access tokens** on a person does the same.

## See what a token did

Press **See its activity** on a token's row or in its details: the [Audit log](audit-log.md) opens,
showing only what was done with that token.

## Revoke a token

Revoke a token that may have leaked, or that belongs to a script nobody uses any more.

1. Press **Revoke…** on its row or in its details.
2. Press **Revoke**.

Every script using it is refused at once, and this can't be undone. You can revoke anyone's token,
the Owner's too. While email is set up, the person who made it (unless that is you) gets an email
naming the token and who revoked it. To give the script access again, the person makes a new token
on their Profile.

## Revoke all of someone's tokens

1. Pick the person in the **Person** menu.
2. Press **Revoke all…**, then **Revoke all**.

Every script using one of their working tokens is refused at once and, while email is set up, they
get one email listing them. This can't be undone.

## When a token ends by itself

A token also stops working, for good:

- when it expires, at the date picked when it was made (its row says **Ending soon** in its last 7
  days, and while email is set up its maker gets an email 7 days before, for a token made for longer
  than that);
- when its maker's password is reset;
- when its maker is deactivated (see [Team](team.md#deactivate-someone)). Reactivating them brings
  none back.
