# PaperStack

A self-hostable document management system. These are the words the product, code and docs use for its core ideas.

## Language

**Organization**:
The workspace that owns documents and the people working in it. A Self-Hosted install has exactly one.
_Avoid_: Tenant, workspace, company, account

**Slug**:
The organization's short, unique, web-friendly name, made from its name at setup and changeable by the Owner or an Admin; it never changes by itself.
_Avoid_: Handle, short name, subdomain

**Logo**:
The organization's picture, shown in the app frame next to its name. An organization has at most one current logo; without one, the first letter of its name is shown on a tile instead. Each new logo gets a new address, so the old one stops loading.
_Avoid_: Avatar, icon, brand image

**User**:
A person who can sign in, identified by their email address. Belongs to organizations only through memberships. The plugin test environment's public names say person for a user (`ps.person`, `addPerson`, `TestPerson`), as a plugin author pictures the one acting; there it always means a user.
_Avoid_: Account, member (that is a role), person

**Verified**:
The state of a user whose email address has been shown to be theirs, by clicking a verify link, accepting an invite, or completing a password reset; the opposite is **unverified**. Being unverified never blocks a user from anything.
_Avoid_: Confirmed, activated

**Membership**:
A user's place in one organization, carrying exactly one role.
_Avoid_: Seat, assignment

**Deactivated**:
The state of a membership whose user may no longer sign in to or use that organization, while everything they made stays. Someone who manages the team **deactivates** a membership and can **reactivate** it later; the opposite state is **active**. Deactivating is never deleting.
_Avoid_: Disabled, suspended, blocked, banned, removed

**Invite**:
An offer, sent to an email address, to join the organization with a role. Someone who manages the team **invites** an address and can **resend** or **cancel** the invite; the person **accepts** it to become a user with a membership. An invite is **pending** until it lapses, then **expired**; an accepted or cancelled invite no longer exists. Someone with only an invite is not yet a user.
_Avoid_: Invitation, pending user, guest

**Role**:
What a membership allows its user to do in the organization: one of Owner, Admin, Member or Viewer.
_Avoid_: Permission level, access level, rank

**Owner**:
The role with full control of an organization. An organization has exactly one owner, created at setup; the role is never handed out by invite or role change.
_Avoid_: Admin, superuser

**Admin**:
The role that manages the organization's people and settings alongside the owner, but can never change or remove the owner.
_Avoid_: Manager, moderator, superuser

**Member**:
The role for everyday work with documents. Means only this role, never a person: a person is a user.
_Avoid_: Editor, contributor, standard user

**Viewer**:
The role that can only browse and download documents.
_Avoid_: Read-only user, guest, reader

**Action**:
One thing a role may or may not do, such as inviting someone or uploading a document. Each role holds a fixed set of actions; a user is **not allowed** to do anything their role doesn't hold.
_Avoid_: Permission, privilege, right, ability

**Setup**:
The one-time first step on a fresh install that creates the organization and its first owner, done either on the setup page or with the `paperstack setup` command on the server. Can never be run again.
_Avoid_: Onboarding, installation wizard, bootstrap

**Setup code**:
A one-time code, visible only to whoever runs the server, that must be entered to complete setup on the setup page (the `paperstack setup` command needs none, since it runs on the server). A new one is made each time the server starts until setup is done.
_Avoid_: PIN, token, invite code, password

**Public address**:
The address people type to reach PaperStack, set by whoever runs the server. Links sent outside the app, such as in emails, always start with it.
_Avoid_: Base URL, domain, site URL, hostname

**Sign in**:
To prove you are a user, with email and password, and so start a session. Its opposite is **sign out**.
_Avoid_: Log in, log out, login, logon

**Session**:
A user's signed-in stay in one browser, ended by signing out (there or from another of the user's sessions), by expiring, when the user's membership is deactivated, or when the user's password is changed or reset.
_Avoid_: Login, token, device

**Access token**:
A secret a user makes so a script can call the API as them in one organization, without signing in. That user is the token's **holder** (never its "owner", which is a role). It can only ever do what its user may do there at that moment, and only what its scopes allow. Any role may make one; the user can **revoke** it, and so can the Owner and Admins. It always **expires**, and it also ends for good when its user's membership is deactivated or their password is reset; a role change or a password change leaves it working.
_Avoid_: Personal access token, API key, API token, token

**Scope**:
One thing an access token or a plugin may be used for: chosen when a token is made, or asked for in a plugin's manifest and approved when the plugin is first turned on, and again whenever it asks for more. Tokens and plugins share the same scopes. A scope only narrows what its holder may otherwise do and never adds to it; it is not an action (what a role holds) or a level (what someone may do in a folder). Some actions, such as inviting people or changing roles, are in no scope, so neither a token nor a plugin can ever do them.
_Avoid_: Permission, right, grant

**Public endpoint**:
A part of the API that a script may call with an access token. It is shown in the API docs, and a breaking change to it is caught and must be recorded.
_Avoid_: External endpoint, open endpoint (an endpoint that needs no sign-in is a different thing)

**Internal endpoint**:
A part of the API used only by PaperStack's own web app for steps a person takes in a browser, such as signing in, setup, accepting an invite or resetting a password. It is hidden from the API docs, may change freely, and never takes an access token.
_Avoid_: Private endpoint, hidden endpoint

**Breaking change**:
A change that can stop a working plugin or script, using only what the docs promise, from running or compiling after an upgrade, such as removing or renaming something it relies on, or asking for a new required input. Adding something new, including a new value in a list of values it reads, is not a breaking change, and neither is a bug fix. No 1.x release makes one, except the smallest change that closes a security hole. A released event name and version is never broken: a breaking change to its shape gets a new version of the event instead.
_Avoid_: Incompatible change, API break

**Deprecated**:
A promised part that still works for all of 1.x, but should no longer be used, because a named replacement exists. It is never removed in 1.x, and only a deprecated part may be removed in 2.0.
_Avoid_: Obsolete, legacy, no longer sent (which means an event version PaperStack stopped sending)

**Experimental**:
A part added in a 1.x release that is not yet part of the 1.x promise: it may change or go away in any minor release, never in a patch, and a plugin or script only reaches it by asking for it on purpose. It either becomes promised or is removed by 2.0.
_Avoid_: Beta, unstable, preview

**PaperStack version**:
The release of PaperStack itself that is running, such as 1.2.0, not to be confused with a document's version. Each database remembers which PaperStack versions have started on it. An older PaperStack version refuses to start on a database a newer one has changed, and a release may name the oldest PaperStack version it upgrades from.
_Avoid_: Version (on its own, which means a document's version), app version

**Upgrade**:
Starting a newer PaperStack version on an existing database, which brings that database and every installed plugin's data up to date on its own. Skipping PaperStack versions is allowed unless the newer one names an oldest version it upgrades from. Going back to an older PaperStack version works only while no newer one has changed the database; otherwise it means restoring a backup.
_Avoid_: Update (for PaperStack itself), migration (which is one step of an upgrade)

**Upgrade step**:
A hand step one PaperStack version needs beyond the usual upgrade, such as adding a setting that became required, written once on the Upgrading page of the Server guide under that version and never cleared. Each starts with when to do it: before the new version starts, or after it starts.
_Avoid_: Upgrade note, migration step

**Brake**:
A pause on one kind of try (signing in, using a link, sending an email) after too many of them, against guessing; while paused, every such try is refused until the pause ends.
_Avoid_: Lockout, throttle

**Flood limit**:
A cap on how fast someone may send requests, against flooding: per signed-in user, or per address when nobody is signed in. Only the requests over the cap are refused, never the caller. "Rate limit" is the everyday phrase for flood limits and brakes together.
_Avoid_: Throttle, quota

**Reset link**:
A one-time link, emailed to a user who forgot their password or made on the server by whoever runs it, that lets them set a new one. It works for a short time and only once. Using it is how a user **resets their password**.
_Avoid_: Reset token, recovery link, magic link

**Verify link**:
A one-time link, emailed to a user at their own request, that makes them **verified** when they press its button. It works for 3 days and only once, and a newer one replaces it.
_Avoid_: Verify token, confirmation link, activation link

**Profile**:
A user's own page: who they are, their email address (with whether it is **verified**, and where to send a verify link) and the sessions they are signed in with.
_Avoid_: Account, my settings, preferences

**Document**:
A file someone keeps in PaperStack, known by its title. It always has at least one version. A document in the trash is out of use until restored.
_Avoid_: File, item, record

**Title**:
The name people see for a document in the list and its details. It starts as the file name without its extension, can be changed, and is never empty. Changing it never changes the file name.
_Avoid_: Name, label, subject

**File name**:
The name, with its extension, that a document's file is saved under when downloaded. It starts as the uploaded file's name; changing it is **renaming**, which never changes the title.
_Avoid_: Name, filename, original name

**Extension**:
The last part of a file name after its final dot, in small letters, such as `pdf` in `Report.PDF`. A name like `scan` or `.env` has none. An extension hints at a file's type but never decides it: the file's contents do.
_Avoid_: Ending, suffix, file type

**Description**:
An optional plain-text note about a document.
_Avoid_: Notes, summary, comment

**Trash**:
The organization's one shared place where deleted documents wait 30 days before they are erased. Deleting a document **moves it to the trash**; from there it can be **restored** just as it was, or **deleted for good**, and **emptying the trash** deletes everything in it for good. A document deleted for good can never come back. Someone sees a document in the trash only if they could see it where it was; once its folder is deleted, a document some people couldn't see is left to the Owner and Admins. A limited document keeps its own people with access while in the trash and when restored, even once its folder is gone.
_Avoid_: Recycle bin, bin, archive, deleted items

**Version**:
One saved copy of a document's file, kept with the name it was uploaded under. The newest one is the document's current version. **Adding a version** ("Upload new version") uploads a file to an open document so it becomes the current version; the earlier versions stay in its history. **Restoring a version** adds a new version holding a copy of an older one's file and marked with the version it came from, so history only grows; it is not the same as restoring a document from the trash.
_Avoid_: Revision, draft, copy, revert, roll back, replace, overwrite, update the file, check in, re-upload

**Change note**:
An optional one-line note, saved with a version when it is uploaded, saying what changed. It is fixed once the version is saved, and a document's first version never has one.
_Avoid_: Change description, comment, notes, label, description

**Thumbnail**:
A small picture of one version's first page or frame, made in the background. Each version has its own, which never changes. A document's list row shows its current version's thumbnail in place of the file-type icon, and shows the icon while the thumbnail isn't ready or the file can't have one.
_Avoid_: Preview, thumb, cover

**File text**:
The words read from a version's file in the background so search can find the document by them. Each version has its own, which stays when newer versions are added; only a document's current version's file text is searched. Anyone who may see a document, and a plugin screen they are looking at, can also read any version's file text, or learn that it isn't read yet or couldn't be read. A file can hold no words at all, such as a scanned page.
_Avoid_: Content, extracted text, OCR text, read text, body

**OCR provider**:
The reader the OCR plugin uses to turn a picture of a page into words, such as Tesseract, the default. Every provider is handed the same tidied-up page picture and gives back the same kind of answer, so another one, such as a cloud reader, can take its place; which one is used becomes a setting of the OCR plugin.
_Avoid_: OCR engine, OCR backend, reader

**AI provider**:
The outside or local AI service the AI plugin asks for suggestions, such as OpenAI or an Ollama server on the person's own computer. Every provider is handed the same instructions, document text and answer shape and gives back an answer of that shape, so another one, such as Anthropic, can take its place; which one is used is a setting of the AI plugin.
_Avoid_: AI engine, LLM backend, model

**Batch**:
The files someone has dropped or picked to upload since they last closed the upload panel. Each file is still sent as its own upload and becomes its own document; a batch is never kept.
_Avoid_: Bulk upload, job, queue

**Upload line**:
The batch's files in the order they were dropped or picked, and the rules for sending them: three at a time, the rest waiting their turn.
_Avoid_: Queue, upload list

**Upload panel**:
The floating panel in the bottom-right corner (a bottom sheet on phones) that shows the batch and how each file is going, on every signed-in page.
_Avoid_: Upload tray, upload dialog, toast

**Duplicate**:
A file whose bytes are exactly the same as a version already kept in the organization, whether that version is the newest or not and whether its document is in the trash, as long as the uploader can see that document. Title and file name play no part. Uploading one brings up the warning "This file already exists", and the user can **skip** it or **upload anyway**.
_Avoid_: Copy, double, near-duplicate

**Tag**:
A short, colored name the organization shares and puts on documents to group them; one document can carry several tags, and everyone in the organization sees the same tags. No two tags in an organization share a name, ignoring upper and lower case. Deleting a tag takes it off every document, but never touches the documents.
_Avoid_: Label, category, keyword

**Folder**:
A named place in the organization that holds documents and other folders. A document is in at most one folder, or in none; a document or folder that is in no folder sits at the **top**. No two folders in the same place that someone can both see share a name, ignoring upper and lower case; a folder hidden from them never blocks a name. Deleting a folder deletes every folder inside it and moves every document inside it to the trash.
_Avoid_: Directory, cabinet, collection, category

**Access**:
Who may see a folder and everything in it, or a single document. Access only narrows where a role's actions apply and never adds an action; the Owner and Admins always see everything. Someone without access gets no sign that the folder exists.
_Avoid_: Permission, sharing, ACL, rights

**People with access**:
The users named on a folder, each at most once and each with exactly one level. On a limited folder only they get in; on an open folder they are the people given a level of their own, while everyone else gets the organization's default level. Only users can be named, never invites, and inside a limited folder only people who can see it. A limited folder may name nobody, leaving it to the Owner and Admins alone. A limited document names people too, but only people who can see its folder, each getting a level no higher than the one they hold there (a saved level above it, such as the one an Undo puts back, is capped by the folder on every check); a document that isn't limited names nobody.
_Avoid_: Members, access list, allowed users, collaborators

**Limited**:
The state of a folder switched to only its people with access, so only they (and the Owner and Admins) see it, and only if they can also see the folder it sits in. A folder that isn't limited **follows** the folder it sits in; at the top it is open to everyone in the organization, even when it names people with access. A document can be limited the same way, but only ever to fewer people than its folder; a document that isn't limited follows its folder.
_Avoid_: Private, restricted, locked, hidden

**Level**:
What one person may do inside one folder: one of View, Download, Upload, Edit, Delete or Manage access, each including every level before it. A level never takes someone past their role (both must allow a thing), and the Owner and Admins always hold every level on every folder.
_Avoid_: Permission, permission level, access level, role

**Default level**:
The one level, set for the whole organization, that someone gets on an open folder when neither that folder nor any folder it follows names them, and always at the top. It is View, Download, Upload, Edit or Delete, never Manage access, and starts at Delete so nothing changes on upgrade. Being named on a folder replaces it there, whether the named level is higher or lower.
_Avoid_: Organization level, base level, everyone's level

**Selection**:
The documents ticked on the documents list for a bulk action, such as adding a tag to all of them at once. It holds only rows loaded on screen, lives only on the open page (never in its address), and any change of the filter (a tag or a field condition added, removed or cleared) clears it.
_Avoid_: Pick, picked, checked

**Row menu**:
The menu of things to do with one document on the documents list, opened by right-clicking its row, its ⋯ button or the keyboard menu key; it always acts on that one document, never on the selection.
_Avoid_: Context menu, right-click menu, kebab menu

**Document page**:
A document's own page, at `/documents/<id>`: its current file on the left and tabs on the right for Details (its description, folder, tags, plugin sections, fields and facts), Access, Versions, Activity (its audit entries, only for someone who may read the audit log) and the plugins' tabs. A document's title in the list or the results opens it, as does Open details in its details panel, and Copy link copies its address.
_Avoid_: Document view, full view, full details, detail view, document screen

**Details panel**:
The floating panel that opens from the right when someone clicks a document's or a plugin's row anywhere but its name: a quick look with the few facts people check most and Open details, which opens the document page or the plugin page for everything else. A document's shows its first page, folder, tags, only the fields filled in, a short facts card and the plugin facts; a plugin's shows its state, what it needs, whether its settings are done, its last job run and its next step (Install, Turn on or Turn off).
_Avoid_: Side panel, sidebar, drawer, inspector, info pane, preview

**Field**:
A named blank the organization defines once (for example "Invoice Number") so people can fill it in on documents; every document has every field, empty until someone fills it. Each field has one type, such as text or number, and an order set by the organization. No two fields in an organization share a name, ignoring upper and lower case. Renaming a field keeps every value; deleting it removes its values from every document for good, but never touches the documents.
_Avoid_: Custom field, metadata, property, attribute

**Value**:
What someone fills in for a field on one document, such as "INV-2041" for "Invoice Number". A field left empty on a document has no value.
_Avoid_: Metadata, field data, entry

**Option**:
One of the fixed, colored answers the organization lists for a select or multi-select field, such as "Legal" for "Department". A select field's value on a document is one option; a multi-select field's value is one or more of its options, each at most once. Options keep an order set by the organization, and no two options in one field share a name, ignoring upper and lower case.
_Avoid_: Pick, choice, item, enum value

**Condition**:
One rule in the documents list's filter that narrows the list by one field's value, such as "Department is any of Finance, Legal" or "Due Date before 31 Oct". Every condition must hold at once, a field appears in at most one condition, and "is empty" means the field has no value.
_Avoid_: Criterion, rule, field filter, query

**Search**:
Looking for documents in use across the whole organization by the words someone types, matched against each document's file name, title, description and file text, ignoring upper and lower case and accents. A document is found when every search word appears in one of them: in the file name, title or description even inside a longer word, in the file text from the start of a word. The best matches come first, and a match in the name or description always comes before a match found only in the file text. Documents in the trash and older versions' names are never searched.
_Avoid_: Query, lookup, find

**Search words**:
What someone types into the search box, such as `contract 2024` or `invoice customer:acme`. Words in double quotes must appear together, in that order.
_Avoid_: Query, keywords, search term, search string

**Search key**:
The word before the colon in search words that says what that word narrows by, such as `customer` in `invoice customer:acme`. It is either a built-in key (`tag`, `type`, `by`, `after`, `before`, `on`, and `has` and `no`, which take another key to ask whether it has a value) or a field's name, ignoring upper and lower case; a name with spaces goes in quotes, and a quoted key always means a field. When a field shares a built-in key's name, the built-in key wins. A `-` in front of a word leaves out the documents it matches.
_Avoid_: Filter, operator, prefix, qualifier

**Results**:
The documents a search finds. Results are only ever documents, never folders or tags.
_Avoid_: Hits, matches, search list

**Audit log**:
The organization's record of what people did in it, such as renaming a document or changing someone's role, newest first. Only owners and admins can read it, and nobody can change or remove an entry in it. It begins when the organization first runs a version that has it; nothing from before is filled in.
_Avoid_: Activity log, history, event log, trail

**Audit entry**:
One line in the audit log: when it happened, who did it, its activity, what it happened to, and from where. It keeps names as they were at that moment, so it still reads right after a rename or a delete.
_Avoid_: Log line, record, event, entry

**Doer**:
Who an audit entry says did it: a user, a plugin (through its plugin token), System (such as the trash clean-up), or someone not signed in (a failed sign-in). `person` is the stored kind of a doer or subject that is a user; it always means a user. The audit log's Person filter picks any doer: a user, or a plugin by its fixed name. Work done through an access token still has the token's user as its doer; the entry also names the token, so the log shows a script's work apart from the person's own. Work typed on the server's command line has the person who named themselves as its doer (or System, for a rescue command); the entry is marked as from the command line. Work done through a plugin's screen has the person looking as its doer, and the entry also names the plugin. A plugin is known by its fixed name, so its work stays its own after it is removed or installed again.
_Avoid_: Actor, user, author

**Activity**:
What an audit entry says happened, such as "renamed a document" or "changed a role". A document page's Activity tab lists the audit entries about that document.
_Avoid_: Action, event, operation, type

**Event**:
A short, versioned message PaperStack sends after something changes, such as "a document was created", for other parts of PaperStack to react to. It is saved together with the change and the audit entry that sends it; an audit entry sends no event or one, and the event points back at that entry. Events have their own names, apart from activities: uploading a file is the activity "uploaded a document" and sends the event "document created". An event is for code to react to; an audit entry is for people to read. An event is kept only for a while after every handler has had it, while its audit entry stays as the lasting record. Events are also published to developers: listed in the event catalogue, shown as webhooks in the API docs, and typed as `PaperStackEvent` in the api-client.
_Avoid_: Notification, message, activity, audit entry

**Handler**:
A part of PaperStack that reacts to events, known by a fixed name such as `thumbnail` or `search-text` that never changes once shipped. Each handler gets a document's events in the order they happened, on its own: one handler being slow or failing never holds up another. An event a handler keeps failing on is set aside for that handler only. A new handler gets only events saved after it arrives. A plugin that lists events is a handler too: it hears only events saved while it is turned on, that plugins may see, and that it did not cause itself.
_Avoid_: Subscriber, listener, consumer

**Installed plugin**:
A plugin an organization's Owner or an Admin has taken in from the plugins folder, either turned on (enabled) or off (disabled); one that is only in the folder is available. Uninstalling forgets it with its approval and settings, and installing it again starts afresh.
_Avoid_: Activated plugin, deactivated plugin, removed plugin

**Held-off plugin**:
An installed plugin PaperStack won't run for now, because its folder is missing, can't be read or doesn't fit this PaperStack, its update failed ("Update failed"), its data is newer than its folder ("Data is newer than this plugin"), it needs settings, or a plugin it needs is off, missing, held off or the wrong version ("Needs <plugin>"). It keeps everything it had and runs again as it was once fixed.
_Avoid_: Broken plugin, suspended plugin, paused plugin

**Official plugin**:
A plugin the PaperStack team makes, whose panels show directly in the web app instead of in a sealed box (every plugin's buttons and menu items show, as PaperStack draws them). It is official only when it is the very copy this PaperStack was built with; a look-alike with the same name, or an edited copy, is not. Being official changes how its screens show, never what it may do: it still asks for scopes and needs approval like any plugin. An official plugin that is a PaperStack feature, such as OCR, comes with PaperStack itself and carries its version number, ready to install; the team's example plugins don't come with it.
_Avoid_: Trusted plugin, verified plugin, first-party plugin, core plugin

**Built-in plugins place**:
The second, read-only plugins place inside PaperStack's own image, holding the official plugins that are PaperStack features, such as OCR, read at start-up beside the plugins folder. A plugin there is only available, never installed by itself, and always carries PaperStack's version; a folder of the same name in the plugins folder can't replace it and is listed as "Can't be read". Running from the repo, there is no such place: OCR is read from the repo's plugins folder like the rest.
_Avoid_: Bundled plugins folder, system plugins, core plugins folder

**Plugin page**:
A plugin's own page under Settings › Plugins, at `/settings/plugins/<name>`, for the Owner and Admins: its tabs Overview, Settings, Commands & jobs, and Scopes & events, where they set up and look after it. Its name in the plugins list opens it, as does Open details in its details panel.
_Avoid_: Plugin settings page, plugin details, plugin screen, plugin view, app page

**OCR status**:
Where the OCR plugin stands with a document's current version: not read yet, waiting, reading, done, failed or skipped, with a reason from a fixed short list for failed and skipped. Done with no words found is still done, not failed. Earlier versions' status is never shown.
_Avoid_: OCR state, processing status, OCR job status

**AI suggestion**:
A value the AI plugin proposes for a document: its title, description, a tag or a field value, shown beside the current value until a person who may edit the document accepts or rejects it. Accepting writes it as that person's own change; a decided suggestion is never offered again by a later run, though a person may bring a decided tag suggestion back to waiting (Undo, or the "Not added" line), first taking an accepted tag off the document. A suggested tag is either one the organization already has or a new one; a new one is created only when accepted, by that person. A field value suggestion only ever fills a field that was empty when the AI read the document, and only with a value that fits the field's type. Suggestions belong to the document, not to one version.
_Avoid_: AI proposal, recommendation, auto-title

**Automatic fill**:
A value the AI plugin writes into a document on its own, as itself, because that feature is set to "Fill in automatically". It only ever fills what is still empty (a title still made from the file name counts as empty) or adds an existing tag, never replaces a value a person set, and what it may not write waits as an AI suggestion instead. A person who may edit the document can undo it while the value is unchanged, and an undone fill counts as rejected.
_Avoid_: Auto-apply, auto-accept, AI edit

**AI run**:
Where the AI plugin stands with making suggestions for a document: waiting, failed with a reason, skipped because the document is in the trash, or done, and which version's text it read. Each new current version gets one run of its own, which replaces the suggestions still waiting. A failed or skipped run counts as having no suggestions yet, so editors may ask again.
_Avoid_: AI status, AI job status

**Give up**:
A plugin's handler saying that trying an event again can't help, such as when the plugin lacks a scope the work needs. The event then counts as failed for that plugin at once, with the plugin's reason, instead of after its last try.
_Avoid_: Abort, cancel, skip, dead-letter

**Plugin manifest**:
The file a plugin carries to say who it is and what it asks for: its name, version, which PaperStack versions it fits, its scopes, the events it wants to hear, its settings, commands and calls, and the buttons and sections it adds to PaperStack's pages. PaperStack reads it before running any of the plugin's code, and an admin approves what it asks for. A plugin's name never changes; a different name is a different plugin.
_Avoid_: Plugin config, package.json, plugin descriptor

**Plugin archive**:
One file holding one version of a built plugin's folder, which whoever runs a server unpacks into its plugins folder. A plugin is published when its archive is somewhere others can download it, such as the release page of the plugin's own repository; it is never installed from npm.
_Avoid_: Plugin package, bundle, plugin zip, plugin release

**Needed plugin**:
A plugin that another plugin's manifest requires, in the versions that will do, such as the AI plugin requiring OCR 1.2.0 or later. Needing a plugin only means it must be running in the same organization (installed, turned on, not held off) in a version that will do; plugins never call each other's code or read each other's data.
_Avoid_: Dependency, prerequisite, parent plugin

**Dependent plugin**:
A plugin whose manifest requires another plugin, such as the AI plugin, which requires OCR.
_Avoid_: Child plugin, add-on, extension

**Plugin SDK**:
The one public package a plugin author builds a plugin with: how a plugin says what it does when installed, turned on or off, or when it hears an event, and what it gets to work with each time (its context). PaperStack supplies its own copy when the plugin runs, so a plugin never carries one.
_Avoid_: Plugin runtime, plugin types, plugin API

**Plugin UI file**:
The ready-made browser file in an official plugin's folder that holds the code for the plugin sections it adds to PaperStack's pages, such as auto-tag's "Auto-tag" box. It uses PaperStack's own copy of React and of the shared Frost components rather than carrying its own, and it changes only when the plugin's folder does. A plugin that only adds buttons needs none.
_Avoid_: Plugin frontend, bundle, remote, plugin app

**Extension point**:
A fixed place on a PaperStack page where a plugin may add something, such as the document toolbar, the document's actions menu, its facts or its document page. PaperStack itself draws a plugin's buttons, menu items and fact lines there from its manifest; only a section or tab on the document page is the plugin's own screen. Each one shows only to people allowed to use the plugin call behind it on that document.
_Avoid_: Slot, hook, extension, mount point

**Plugin section**:
A box a plugin adds to a page at an extension point and draws with its own code, such as auto-tag's "Auto-tag" box on a document's document page showing why each tag was added. If it breaks, only that box says so; the rest of the page keeps working.
_Avoid_: Plugin panel, widget, extension

**Sandboxed section**:
A plugin section of a plugin that isn't official, shown in a sealed box of its own: it can't read the page around it, the person's sign-in or anything else, and talks to the page only over the message bridge. An official plugin's section is shown directly in the page instead (a native section); both are written the same way and get the same props.
_Avoid_: Frame section, iframe section, sealed section, untrusted section

**Message bridge**:
The only way a plugin section shown in a sealed box talks to the page around it: the page hands it what it may know (the open document, the person looking, the theme), and the box may ask the page for a short list of things, such as running its plugin's calls or reading through the API as the person looking. The box can never reach the page any other way.
_Avoid_: postMessage API, frame API, channel

**Plugin fact**:
A line a plugin adds to a document's Facts card, a short label and value such as "Auto-tag reason: file type is PDF", read-only, shown like PaperStack's own facts and hidden when the plugin has nothing to say for that document.
_Avoid_: Metadata line, custom field, field

**Plugin setting**:
One value an organization's Owner or Admins choose for a plugin, such as which tag to give invoices. The plugin's manifest lists its settings with their types and defaults; each organization keeps its own values, and the plugin can read them but never change them.
_Avoid_: Plugin config, configuration, option, preference

**Plugin secret**:
A plugin setting that must stay hidden, such as an API key. It is stored encrypted, never shown back to anyone (only whether it is set), kept out of the audit log, events and API answers, and readable only by its plugin while it runs.
_Avoid_: Credential, password, token, sensitive setting

**Auto OCR**:
The OCR plugin's on/off setting that makes every new document and new version be read on its own, however the file arrives. While it is off, a file is read only when someone presses "Run OCR" on it, and files left unread show that Auto OCR was off. Turning it back on reads only what comes next, never the files that came in while it was off. It is not the same as turning the OCR plugin off, which stops all reading.
_Avoid_: Automatic OCR, OCR on upload, auto-read

**Installed language**:
An OCR language this server can read, either built in or added by an admin dropping its file into the `ocr-languages` folder. A language can be ticked in the OCR plugin's Language setting without being installed; documents then fail to read until it is.
_Avoid_: Available language, downloaded language

**Plugin text**:
Words a plugin hands PaperStack for one version of a document, such as the words the OCR plugin reads in a photo. Only the plugin itself can hand it in, for any version it may see. Each plugin keeps at most one per version, marked with the plugin's fixed name, and its next hand-in replaces it. Search finds a document by its current version's plugin text just as by its file text, and anyone who may read the file text may read it too. It is PaperStack's own, not plugin data: it stays when the plugin is turned off or uninstalled.
_Avoid_: OCR text, extra text, added text

**Plugin data**:
The records a plugin keeps for itself in its own tables, such as auto-tag's list of every document it tagged and why. It is set apart from PaperStack's own records, which a plugin reaches only through the API, and from its plugin settings, which an organization's Owner or Admins choose. When the plugin is uninstalled, the Owner or Admin chooses to keep it, so installing the plugin again (the same or a newer version) picks it up, or delete it for good. Data kept that way shows on Settings → Plugins as a "Kept" row with its size, even when the plugin's folder is gone, and can still be deleted from there.
_Avoid_: Plugin storage, plugin database, plugin DB

**Plugin migration**:
A change a plugin ships to create or reshape its plugin data, such as adding a "reason" column to auto-tag's list. Each one is done once per install, when the plugin is installed or PaperStack starts after an upgrade, and is never undone; if one fails, the plugin is switched off and its data stays as it was.
_Avoid_: Plugin upgrade script, down migration

**Secrets key**:
The one key a PaperStack server uses to lock and unlock every plugin secret. Whoever runs the server makes it and keeps it safe apart from the database backups; without it the plugin secrets can't be read and must be entered again. It can be changed for a new one, keeping the old one only until every secret is locked again with the new key.
_Avoid_: Encryption key, master key, app key

**Backup**:
One file holding a whole PaperStack install as it was at one moment: its database, every stored file, its plugins and OCR languages folders and its settings without secrets. Whoever runs the server makes one with `paperstack backup` and brings an install back from it with `paperstack restore`. A **backup without files** leaves out the stored files, for an install that keeps them safe some other way; restoring one needs those files already back in storage. A backup can be **checked** without restoring it. It is not an export, which is a person's own documents for use outside PaperStack.
_Avoid_: Dump, snapshot, archive, export

**Plugin token**:
The secret a plugin calls the API with while it is enabled in an organization. It belongs to the plugin, not to a person: work done through it has the plugin as its doer, and it can only do what the plugin's approved scopes allow. It is never an access token, which always acts as its user. PaperStack makes it, keeps it short-lived and renews it by itself; no person ever makes, sees or revokes one, and turning the plugin off ends it at once. A plugin's screen in the web app never holds one: it acts as the person looking.
_Avoid_: Plugin access token, app token, API key, token

**Plugin command**:
A button a plugin offers on its own page in Settings → Plugins that starts one of the plugin's jobs when the Owner or an Admin clicks it. The plugin describes its commands in its manifest; it can never press them itself, and a command does nothing but start its job.
_Avoid_: Admin action, action, button action

**Plugin list action**:
A button a plugin adds to the selection bar of the documents list that starts one of the plugin's jobs on the selected documents, such as auto-tag's "Re-tag" on 20 ticked invoices. It never waits for an answer: it says the work started and reports when it ends, while the page stays open.
_Avoid_: Bulk action (alone), plugin bulk command, list command

**Plugin call**:
A named piece of a plugin's code that PaperStack runs at once when someone clicks the plugin's button or opens its section, on a document or on the plugin's own settings page, and whose answer it waits for, such as auto-tag's "Re-tag", "why was this tagged" or "Clear history". The plugin does the work as itself, only for people whose role and access allow it there. A call either only reads or changes something; slow work it hands to a plugin job.
_Avoid_: Plugin action, action, plugin request, RPC

**Plugin job**:
A kind of background work a plugin defines, such as "re-tag documents". It is only a definition; each time it is started it makes a job run. Plain "job" means PaperStack's own background work, such as making a thumbnail.
_Avoid_: Task, job (alone), plugin task

**Job run**:
One start of a plugin job in one organization, with its own status: waiting, running, finished, finished with failures, failed or stopped. Many runs of the same job can exist side by side.
_Avoid_: Execution, instance, job

**Job item**:
One piece of a job run, usually one document, done and tried again on its own, so one failing item is listed as failed while the rest carry on.
_Avoid_: Step, chunk, sub-job

**Background work**:
Everything PaperStack does after answering a request, as Settings → System lists it: its own queues (Thumbnails, Reading file text, Event deliveries), named `thumbnails`, `file-texts` and `event-deliveries` in logs and metrics, and each plugin's job runs. Each queue counts what is waiting, running and failed.
_Avoid_: Tasks, jobs (for all of it), queue (for a plugin's runs)

**Failed item**:
A job of a core queue that used all 5 tries or gave up for good, or a handler's delivery of an event that did, kept 30 days so the Owner or an Admin can see why and **retry** it with 5 fresh tries. A try that will run again is not a failed item.
_Avoid_: Dead letter, error, failed job (for deliveries too)

**Request id**:
The id web gives each request it serves, which follows the work it starts into the api, jobs, event deliveries, job runs and a plugin's own api calls, so their log lines can be found together. Shown to the person as a short reference when something goes wrong on PaperStack's side.
_Avoid_: Trace id, correlation id, reference number

**Ending line**:
The one log line written when a request, a job, a handler's delivery or a job item ends, with its ids, its duration and how it went (done, a try that runs again, or giving up).
_Avoid_: Access log, finish line, completion log

**Error report**:
What PaperStack sends to the admin's own Sentry-compatible tracker about an unexpected error, when `SENTRY_DSN` is set: built only from a fixed list of fields (the app, the error's type, its cleaned message, its stack frames, the request id and the route or queue), never document data.
_Avoid_: Crash report, exception, event (that is a change PaperStack sends), telemetry

**Metrics**:
The numbers the api and the worker serve for the admin's own Prometheus-style monitoring on `METRICS_PORT`, such as how many items wait in each queue, labelled only with fixed words, never ids, paths or names.
_Avoid_: Stats, telemetry, analytics

**Export**:
One archive a person has PaperStack build from a folder, a selection or (Owner and Admins only) the whole organization, to open on any computer without PaperStack: each document's files in their folders, its versions, its words and its metadata in a spreadsheet. Documents the person may only View, and documents in the trash, are left out, and the export says which.
_Avoid_: Backup, dump, download all, bundle

**Test environment**:
A stand-in PaperStack that a plugin author's own tests run their plugin against, such as uploading "Invoice.pdf" and checking the plugin tagged it "PDF". It runs on the author's computer with nothing else installed, and it is not a real PaperStack server.
_Avoid_: Test server, mock PaperStack, sandbox, test harness

**User guide**:
The part of PaperStack's documentation for everyone who uses the app, such as Ali uploading and searching, including the Owner's and Admins' in-app work like changing someone's role.
_Avoid_: Admin guide, manual, help

**Server guide**:
The part of PaperStack's documentation for whoever installs and runs the server, such as installing, setting up storage and email, backing up and upgrading. That person may hold no role in the app at all.
_Avoid_: Administrator guide, admin docs, ops docs

**Developer guide**:
The part of PaperStack's documentation for people building plugins or calling the API, such as Maya going from a scaffolded plugin to a published one. It explains and walks through tasks, and points to the generated API docs and event catalogue for the exact contract.
_Avoid_: Developer portal, API docs, SDK docs

**Core**:
PaperStack itself: the server, the web app and everything they are built from, as opposed to plugins and the public packages that plugin authors and scripts build with.
_Avoid_: Main app, platform, PaperStack server

**Core license**:
The terms the core is shared under: anyone may run it, change it, use it for their own organization and hire others to set it up or support it, but nobody may sell it as a hosted service without OctaByte's permission. Each release becomes open source two years after it comes out, so until then PaperStack is called source-available, never open source.
_Avoid_: Open source license, EULA, terms of service

**Contributor agreement**:
The agreement anyone outside OctaByte signs once before their first change to PaperStack is accepted. They keep the copyright, but they allow OctaByte to offer their work under any license, including a paid one.
_Avoid_: CLA (in user-facing text), copyright assignment, DCO, sign-off

**Third-party notices**:
The list, shipped with PaperStack, of the outside software inside it, with each one's license text and where to get the source of the copyleft parts. Linked from the About panel as "Open-source software used".
_Avoid_: Credits, attributions, acknowledgements, licenses page
