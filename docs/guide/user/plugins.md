# Plugins

Plugins add features to PaperStack. Two come with it, ready to install: **OCR**, which reads the
words in scans and photos (see [Scanned documents and OCR](ocr.md)), and **AI**, which suggests a
title, description, tags and field values for new documents (see
[AI suggestions and automatic fills](ai-suggestions.md)). You install, turn on and set up every
plugin on **Settings → Plugins**.

Any other plugin first has to be on the server: whoever runs it downloads the plugin's **Plugin
archive** and puts it in the plugins folder (see
[Install a plugin archive](../server/plugins.md#install-a-plugin-archive) in the Server guide). From
then on it shows in your list and is installed the same way as OCR and AI. Each plugin brings its own
instructions, such as the settings it needs: look in its README or on its download page.

> [!NOTE]
> Only the Owner and Admins can do this.

## The plugins list

Open **Settings** and pick **Plugins**. The list shows every plugin PaperStack found, by name, with
its **Version**, its **State**, and how many **Scopes** it asks for (the things it may do, with how
many are **strong**: those that change things rather than only look). OCR and AI carry an
**Official** badge.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/plugins/plugins-list.dark.png">
  <img alt="The plugins list with the official AI and OCR plugins, not installed" src="images/plugins/plugins-list.light.png">
</picture>

The state says where a plugin stands:

- **Not installed**: it is in the plugins folder, ready to install.
- **Installed**: installed but off.
- **Enabled**: on and running.
- **Needs settings**, **Needs approval** or **Needs** another plugin, such as "Needs OCR >=0.2.0":
  something is waiting for you (see below).
- **Doesn't fit**, **Missing**, **Can't be read**, **Update failed** or **Data is newer than this
  plugin**: a problem on the server (see [When a plugin can't run](#when-a-plugin-cant-run)).

A plugin's name is a link to its page (see below); Ctrl-click it (Cmd-click on a Mac) to open the
page in a new tab. Click anywhere else on its row, or pick **Details** in its ⋯ menu, for a quick
look in a panel on the right:

- its name with its **Official** badge, its version and the start of its description;
- **Open details**, which opens its page, and beside it the **next step** button (see below);
- at a glance: its state, the plugins it needs and those that need it (click one to look at it
  instead), whether its settings are **Complete** or which required ones are still empty (with
  **Fill in**, which opens its page's **Settings** tab), and its last job run;
- its problems, if any, since they stop it from running.

Everything else, such as its settings, commands, jobs and scopes, is on its page. The ⋯ menu holds
the steps its state allows.

## A plugin's page

Each plugin also has its own page, at `/settings/plugins/<name>` (such as
`/settings/plugins/ocr`), which you can bookmark or share with another Owner or Admin. Its top shows
the plugin's name with its **Official** badge, its state, its version and the PaperStack versions
it fits, then two buttons:

- the **next step**: **Install** when it isn't installed, **Turn on** when it is installed but off,
  **Turn off** when it is on. It opens the same pop-up as the ⋯ menu. A plugin that can't take any
  of these steps, such as one that doesn't fit, shows none;
- the ⋯ menu, with every step its state allows. **Uninstall…** is only there, since it can delete
  data.

Under them, the page has four tabs:

- **Overview**: its description, the **Ready to run?** list when it needs other plugins, what it
  adds to PaperStack, its problems, and its facts with **Data it keeps**. The plugins it needs and
  those that need it are links to their own pages.
- **Settings**, once it is installed: its settings form and, under it, any section of its own.
- **Commands & jobs**: its commands and its job runs.
- **Scopes & events**: the scopes it asks for in plain words, the strong ones marked, and the
  events it hears.

## Install a plugin

1. Pick **Install…** in the plugin's ⋯ menu, or press **Install** at the top of its page.
2. The pop-up lists the scopes it will ask you to approve when you turn it on. Press **Install**.

The plugin is now **Installed** but still off: it does nothing until you turn it on. Fill in its
settings first if it needs any.

## Turn a plugin on and approve its scopes

1. Pick **Turn on…** in the plugin's ⋯ menu, or press **Turn on** at the top of its page.
2. The pop-up shows what you are allowing. The plugin works for the whole organization, as itself,
   not as you:
   - **It can see**, **It can change** and **It can do what can't be undone**: its scopes, in plain
     words, such as "Upload, change and delete documents";
   - **It hears when**: the events it reacts to, by their technical names, such as `document.created`
     for a new document being uploaded;
   - **Where it works** and, when there is something to do first, **Before turning it on**.
3. Press **Approve and turn on**.

It is now **Enabled**. Turning it off and on again later asks nothing new.

Sometimes turning on can't happen yet:

- **Required settings are empty**: on its page, its **Settings** tab opens instead, its empty
  settings marked and a note naming them. On the plugins list, its quick look opens with
  **Fill in**, which takes you there. Fill them in, press **Save changes**, then turn it on.
- **It needs another plugin**, such as AI, which needs OCR: a pop-up says which one isn't running,
  and its page's **Overview** starts with a **Ready to run?** list ticking each plugin it needs.
  Press **Install** or **Turn on** there for each one that isn't running yet, then turn this one
  on.

## Change a plugin's settings

Open the plugin's page and pick its **Settings** tab, which shows its form once it is installed:

- each setting has its help under it, a **Required** mark when it must be filled in, and a
  **Default** or **Changed** tag; **Use default** puts a changed one back;
- **Secrets**, such as an API key, are never shown again once saved, not even in part. Each says who
  set it and when, with **Replace** to type a new one and, when it is optional, **Clear**.

Press **Save changes**, or **Discard** to undo what you typed. If something can't be saved, a note at
the top lists every setting to fix, and each one says why. Some plugins also add a section of their
own under the form, such as a preview of what they will do.

What the official plugins' settings and commands do is on their own pages: OCR's catch-up commands
on [Read documents again](ocr.md#read-documents-again), AI's choices on
[AI settings](ai-suggestions.md#ai-settings), and connecting AI to a provider on
[Connect an AI provider](../server/plugins.md#connect-an-ai-provider) in the Server guide.

## Approve new scopes after an update

When a plugin is updated (by whoever runs the server, or with PaperStack itself for OCR and AI) and
the new version asks for more scopes than you approved, its state shows **Needs approval**. It keeps running with what you
approved before. Pick **Approve new scopes…** in its ⋯ menu: the pop-up lists only the new ones.
Press **Approve**.

## Run a plugin's commands and follow its jobs

Open the plugin's page and pick its **Commands & jobs** tab.

- **Commands** are one-off tasks the plugin offers, each a button with what it does, such as OCR's
  **Read documents not read yet**. Some ask before they run. Under each button, the last run says
  how it went. Commands work only while the plugin is on.
- **Jobs** shows the plugin's work in the background: each run still going with its progress (such
  as "312 of 500 done · 4 failed") and **Stop**, then the past runs. Click a run to see who started
  it, its counts and the items that failed with their errors (**Download all as CSV** for all of
  them). **Try the failed ones again** starts a new run of just those, while the plugin is on.

**Settings → System** names a plugin whose runs ended with failures, with a link to this tab (see
[System status and background jobs](system-status.md)).

## Turn a plugin off

Pick **Turn off…** in its ⋯ menu (or press **Turn off** at the top of its page) and press
**Turn off**. It stops at once and runs its clean-up
step; its settings and data stay, and you can turn it on again later.

If running plugins need it, the pop-up names them first. **Turn off and hold them off** turns it off
anyway: those plugins wait until it is back on.

## Uninstall a plugin

Turn the plugin off first, then pick **Uninstall…** in its ⋯ menu. Uninstalling always removes its
install and the scopes you approved, its settings and secrets, and its plugin tokens and job runs.
For the records it keeps, pick:

- **Keep its data** (nothing is lost): install it again later, even a newer version, and it carries
  on where it stopped;
- **Delete its data**: its records are deleted for good, now. Type the plugin's name to confirm.

Press **Uninstall** (or **Uninstall and delete data**). Kept data shows under the list as a **Kept**
row with its size, with **Install again** while the plugin is still in the plugins folder and
**Delete data** to delete it later. A plugin that other installed plugins need can't be uninstalled
while they are installed: the pop-up names them.

Uninstalling doesn't take the plugin out of the plugins folder; whoever runs the server does that.

## What a plugin adds to PaperStack

A plugin can add buttons and ⋯ menu items to a document's details panel and page, a section or a
tab on its [document page](documents.md#document-page), and lines in its facts. Its page's
**Overview** lists them under **Adds to PaperStack**: each entry, where it sits and who sees it, such
as "Members and up" or "Everyone". None shows on limited documents.

Buttons and menu items look the same for every plugin: PaperStack draws them itself. Sections show in
one of two ways:

- An **official** plugin, one PaperStack ships, such as OCR and AI, shows its sections as part of
  PaperStack's page, marked **Official plugin**. It is official only while it is the very copy this
  PaperStack came with: an edited copy or a look-alike shows **Not the official copy**.
- Every other plugin shows its sections **sandboxed**, in a box marked **Not official · sandboxed**
  with a dashed edge. The box can't read the page around it, the person's sign-in or anything else;
  it sees only what both the person looking and the plugin may see. If it hangs or breaks, only the
  box says so, with **Wait** and **Reload**; the rest of the page keeps working.

PaperStack alone decides which way a plugin shows: no plugin can choose. A section a plugin adds to
its own page, under the settings form on its **Settings** tab, shows the same way, and it can never
save the plugin's settings: only the form does.

## When a plugin can't run

A strip at the top of the page, **Can't run here**, names each plugin with a problem on the server and
why. It keeps everything it had and runs again once fixed. Send the reason to whoever runs the
server (see [A plugin that can't be read](../server/plugins.md#a-plugin-that-cant-be-read) in the
Server guide):

- **Doesn't fit**: it was made for another PaperStack version.
- **Missing**: its folder is gone from the plugins folder.
- **Can't be read**: its folder isn't a working plugin. A **Can't be read** box under the list shows
  every problem found in it, for the plugin's maker.
- **Update failed**, **Data is newer than this plugin**: updating its data didn't work, or an older
  copy was put back after a newer one.

A strip **Waiting on another plugin** names each plugin held off because one it needs isn't running.
It comes back by itself once that plugin runs again.
