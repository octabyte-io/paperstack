# Audit log

The audit log is the record of what people did in your organization: who uploaded, changed, moved or
deleted what, who changed a role or a setting, who signed in. Each line is an **Audit entry**. Nobody
can change or remove one, not even the Owner. Open **Settings** and pick **Audit log**.

> [!NOTE]
> Only the Owner and Admins can do this.

## Read the audit log

The newest entries come first. Each row says:

- **When** it happened;
- **Who** did it: a person by the name they had then, **System** for PaperStack's own work, **Not
  signed in** for someone who wasn't (such as a failed sign-in), or a plugin with a **Plugin** badge.
  Under the name, it also says when it was done through an access token, and which one, or from the
  server's command line;
- the **Activity**, such as "Uploaded a document" or "Changed a role";
- **What** it happened to, such as the document or the person;
- **From** where: the address and browser it came from.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/audit-log/audit-log.dark.png">
  <img alt="The audit log, newest first, with who did what and from where" src="images/audit-log/audit-log.light.png">
</picture>

**Show older entries** at the bottom loads more. The log never says how many entries there are in
all.

## See an entry's details

Click an entry to open it in a panel on the right. It shows the exact time to the second, who did it
with their email, the activity, and what it happened to, then:

- **What changed**: each value before and after, such as a title from "scan_0042.pdf" to "Lease
  2026";
- **Event it sent**, for a change to a document: how it was handed on to what reacts to it, such as
  search and plugins (**Waiting**, **Trying again**, **Delivered** or **Failed**). Events are kept 30
  days after they are delivered, so an older entry says its event is no longer kept;
- **From where**: the address, browser and full browser details, or the server's command line, or the
  plugin and its version, or "Done by PaperStack itself, not from a browser."

## Entries that belong together

One thing you do can lead to many entries, such as emptying the trash, which deletes each document in
it. The first entry then shows, for example, **▸ 5 entries** under its activity: click it to open
the entries it started right under it. Each of those says **Part of:** and the entry that started it.

## Filter the audit log

The bar above the list narrows it down:

- **Person**: **Me**, **System**, **Not signed in**, anyone on the team (deactivated people too), or
  a plugin. Type in its box to find someone.
- **Activity**: tick an area, such as **Documents**, **Folders**, **People**, **Sign-in and
  passwords**, **Access tokens** or **Plugins**, or single activities in it.
- **Dates**: **Any time**, **Today**, **Last 7 days**, **Last 30 days**, or **From a day** and **To a
  day** on a calendar.

Each filter shows as a chip with an × to take it out; **Clear filters** takes them all out. The
filters are part of the page's address, so you can send it to another Admin: they see the same
filtered list.

## Follow an entry further

The bottom of an entry's details offers ways on from it:

- **Show the 5 entries this started**, for an entry that started others;
- **Everything by this person** (or **by this plugin**, **by System**, **by someone not signed in**);
- **Show everything done with this token**, for an entry made through an access token;
- **Everything about this document** (or this folder, this person, the organization…).

From [Organization access tokens](organization-access-tokens.md), **See its activity** opens the log
filtered to one token the same way.

## One document's entries

A document's own page has an **Activity** tab with just that document's entries, newest first, each
saying who did what and when (see [Document page](documents.md#document-page)). **See all in the
audit log** there opens this page filtered to the document, with every column and each entry's
details.

## How long entries are kept

The audit log keeps every entry forever, unless whoever runs the server sets it to keep only so many
days (see [Keeping the audit log](../server/security.md#keeping-the-audit-log) in the Server guide).
There is no setting for this in the app.
