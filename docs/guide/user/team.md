# Team

The Team page is everyone in your organization and everyone invited to join: their roles, when they
joined and last signed in. From here you invite people, change their roles and deactivate someone
who leaves. Open it with **Team** at the bottom of the sidebar.

> [!NOTE]
> Only the Owner and Admins can do this.

## See your team

The heading says how many people and open invites there are, such as "8 people · 2 invites". The
list shows each person's **Name** and email, **Role**, when they **Joined** and their **Last sign-in**
("Never signed in" for someone who hasn't yet). Invites come after the people, each with a
**Pending** or **Expired** pill.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/team/team-list.dark.png">
  <img alt="The Team page listing three people and one pending invite" src="images/team/team-list.light.png">
</picture>

The tabs above the list show **All**, only **People**, only **Invites**, or only those
**Deactivated**. Click a row to open its details in a panel on the right.

## The roles

Everyone has one role:

- **Owner**: the person who set PaperStack up. Can do everything. Their role is locked (a lock shows
  beside it) and they can't be deactivated.
- **Admin**: everything, like the Owner: documents, team, roles and settings. Admins can't change or
  deactivate the Owner.
- **Member**: views, downloads and uploads documents, edits and deletes them, makes folders and tags,
  and shares folders and documents with others.
- **Viewer**: only views and downloads documents.

What someone may do in a given folder also depends on their access there (see
[Who can see what](access.md)).

## Invite someone

1. Click **+ Invite someone by email**, the last row of the list.
2. Type their **Email**.
3. Pick their **Role**. It starts on **Member**; the line under it says what the role can do.
4. Press **Invite**.

The panel then shows the invite. With email set up, it says **Invite sent to** their address, and
they get an email with a link to join. If email isn't set up (**Email isn't set up on this server**)
or the email couldn't be sent, the invite is still saved and the panel shows its link at once: copy
it and send it to them any way you like, such as in a chat message.

An invite link works once, for 7 days. The person picks their own name and password when they join
(see [Getting started](getting-started.md#join-your-team-with-an-invite)).

An email can't be invited if it is **Already on the team**, **Already invited** (use **Resend**
instead) or belongs to someone deactivated here (reactivate them instead).

## Send an invite again or copy its link

Click the invite's row. Its details show its role, who invited them, when it was sent and when it
expires. An expired invite offers the same buttons as a pending one.

- **Resend** emails the invite again with a new link that works for another 7 days. The earlier link
  stops working. If email isn't set up or the email can't go, nothing is sent and the earlier link
  still works.
- **Copy invite link** makes a new link and copies it, for sending another way. It also works for 7
  days, and the earlier link stops working.

## Cancel an invite

Open the invite and press **Cancel invite**, then **Yes, cancel invite**. Its link stops working and
it leaves the list.

## Change someone's role

Pick the new role in the role menu on their row.

- **Raising** someone, such as a Member to Admin, happens at once.
- **Lowering** someone asks first, such as "Make Ana Diaz a Viewer?", listing what they will no
  longer be able to do. Press **Make Viewer** (the button names the role). It takes effect on their
  next click.

The Owner's role can't be changed, and you can't change your own: their row and yours show the role
without a menu.

## Deactivate someone

When someone leaves, deactivate them instead of deleting anything:

1. Click their row.
2. Press **Deactivate…**, then **Deactivate**.

They are signed out at once, on every device, and can't sign in any more. Their access tokens stop
working for good, even if you reactivate them later. Their documents stay, and invites they sent
keep working. Their row shows a **Deactivated** pill, and their name stays on everything they did.

The Owner can't be deactivated, and nor can you: their details say so instead of offering the
button.

## Reactivate someone

Open a deactivated person (the **Deactivated** tab lists them) and press **Reactivate**. They can
sign in again with the same password and get the same role back.

## See someone's access tokens

Open a person and press **See their access tokens**: the access tokens they made for their scripts,
which you can revoke (see [Organization access tokens](organization-access-tokens.md)).
