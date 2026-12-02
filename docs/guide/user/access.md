# Who can see what

Two things decide what you can do with a document. Your **role** says what you may do at all: a Viewer
can only look and download, a Member can also upload, edit and delete. **Access** says where: which
folders and documents you can see, and at which **level**. Both must allow a thing.

The Owner and Admins always see everything, at every level. Someone without access to a folder gets no
sign that it exists: it is missing from their folder tree, their lists and their search results.

## The levels

A level is what one person may do inside one folder. Each level includes every level before it:

| Level                 | What it lets you do                                                   |
| --------------------- | --------------------------------------------------------------------- |
| **Can view**          | Open and preview documents.                                           |
| **Can download**      | Also download the files.                                              |
| **Can upload**        | Also add new documents.                                               |
| **Can edit**          | Also rename, change details, upload new versions and make subfolders. |
| **Can delete**        | Also move documents out and send them to the trash.                   |
| **Can manage access** | Also choose who has access and at which level.                        |

A level never takes you past your role. A Viewer can't be given more than **Can download**, and when
someone's role is lowered, a level above it stops counting: the panel then says, for example, "role
limits to Can download".

When a folder gives you less than your role allows, a note under its title says so, such as "You can
view in Clients. You can't download, upload, edit or delete here."

## How a folder's access works

A folder is either **open** or **limited**.

- An **open** folder follows the folder it sits in. At the top, it is open to everyone in the
  organization. Everyone who can see it gets the organization's **default level** there, unless they
  are named on it (or on a folder it follows) with a level of their own, which then counts instead,
  higher or lower.
- A **limited** folder is seen only by the people named on it, each at their own level, plus the Owner
  and Admins. Someone named on it must also be able to see the folder it sits in. A limited folder
  shows a people mark in the folder tree, and a line under its title, such as "Only 3 people can see
  HR, plus the Owner and Admins".

Folders inside a limited folder follow it, so naming the right people once on "HR" covers everything
inside it. The default level starts at **Can delete** and is set in
[Organization settings](organization-settings.md).

## See who has access to a folder

Open the folder and press **Who has access** beside its title. A panel opens from the right with:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/access/folder-access.dark.png">
  <img alt="The Who has access panel of the Invoices folder, with one person who can view" src="images/access/folder-access.light.png">
</picture>

- **Who can see it**: everyone (who can see the folder above, or everyone in the organization at the
  top), or **Only people with access**;
- on an open folder, what everyone else gets, such as "Everyone else: Can delete · default level";
- the people named on the folder, each with their level;
- **Owner and Admins**, who always have every level;
- **From folders above**: people whose level here comes from a folder higher up, such as "Ali Khan ·
  Can view · from Clients".

Only people who may manage access to the folder (**Can manage access**) get the button. Others don't
see who is named; the note under the title tells them their own level.

## Give someone access to a folder

You need **Can manage access** on the folder, and to be a Member, Admin or the Owner.

1. Open the folder and press **Who has access**.
2. Type a name in **Add people…** and pick the person. Only Members and Viewers who can see the folder
   above are offered; the Owner and Admins need no naming.
3. Pick the **Level to give** (it starts at **Can view**) and press **Add**.

Each change is saved at once, and a note offers **Undo**. To change someone's level, open the menu at
the end of their row and pick another; **Remove access** at its bottom takes them off. If you lower or
remove your own Manage access, PaperStack asks first, since only someone who manages the folder, the
Owner or an Admin can give it back.

## Limit a folder to chosen people

1. In the folder's **Who has access** panel, pick **Only people with access** under **Who can see it**.
2. PaperStack asks first and names who will lose access. Press **Yes, limit it**.

From then on only the people named on the folder, plus the Owner and Admins, can see it and everything
in it. A limited folder may name nobody, which leaves it to the Owner and Admins alone. To open it up
again, pick the "Everyone…" choice under **Who can see it**.

## Limit one document

A single document can be limited to fewer people than its folder, such as a salary agreement in a
folder the whole team uses. Open the [document page](documents.md#document-page), pick the **Access** tab
and look at **Who has access**:

- **Follows folder Contracts** means everyone who can see the folder can see the document, at the
  level the folder gives them; tap it to see them.
- **Limited to chosen people** means only the people named on the document, plus the Owner and Admins.
  Its title carries a **Limited** tag.

To limit it, you need **Can manage access** on it:

1. Press **Limit to chosen people**.
2. Add people from **Add from** the folder's people, each at a level no higher than the folder gives
   them. Only people who can see the folder can be added. As a Member, you start with only yourself.
3. Press **Limit**. PaperStack names who will lose access first.

Change or remove each person from their level menu, as on a folder. **Follow Contracts again** (the
button names the folder) gives the document back to everyone who can see its folder; PaperStack asks
first and names who gets access back.

Anyone without Manage access only sees whether the document follows its folder or is limited, and
their own level, never who else is named.

## What happens when things move

- Moving a document or folder to another folder can change who sees it. PaperStack asks first, naming
  who will gain or lose access, such as "Only the people with access to HR will see this."
- A limited document stays limited wherever it goes: in another folder, in the trash, when restored,
  even at the top once its folder is deleted.
- A deactivated person stays named on folders and documents, marked **Deactivated**, but can't sign
  in.
