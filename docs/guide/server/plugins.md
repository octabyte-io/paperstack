# Plugins

This page covers where plugins live on the server, how to install and update one, which plugins you
can trust with what, the two plugins that ship with PaperStack (OCR and AI), plugin secrets, and the
database a plugin uses. Turning plugins on and setting them up in the app is in the User guide's
[Plugins](../user/plugins.md) page.

## The plugins folder

Plugins come only from the `plugins` folder next to `compose.yaml` (set `PLUGINS_FOLDER` in `.env` to
use another one). Each plugin is one folder in it, ready to run: its `manifest.json`, its
`package.json` and its built JavaScript. The folder is mounted into the api (writable, for backups)
and read-only into the worker at `/var/lib/paperstack/plugins` (the api's `PLUGINS_PATH` setting, already set in its image), and
both read it only when they start, so after adding, replacing or removing a plugin run:

```sh
docker compose restart api worker
```

## Install a plugin archive

A plugin you get from someone else comes as a **Plugin archive**: one `<name>-<version>.tar.gz` file
with the plugin's folder at the top. To install it, next to `compose.yaml`:

1. Download the archive from where its maker publishes it, for example the plugin's GitHub release
   page.
2. Unpack it into the plugins folder:

   ```sh
   tar -xzf word-count-1.2.0.tar.gz -C plugins/
   ```

   This makes the folder `plugins/word-count`.

3. Restart the api and the worker, which read the folder only when they start:

   ```sh
   docker compose restart api worker
   ```

4. Install it, turn it on and approve the scopes it asks for in Settings → Plugins (the User guide's
   [Plugins](../user/plugins.md) page shows how), or from a terminal:

   ```sh
   docker compose exec api paperstack plugin install word-count --as sara@example.com
   docker compose exec api paperstack plugin enable word-count --as sara@example.com
   ```

**To update a plugin**, do the same with the new archive: delete the plugin's old folder
(`rm -r plugins/word-count`), unpack the new archive in its place, and restart the api and the
worker. If the new version asks for more scopes, it waits until an Owner or Admin approves them.
Read its release notes first: they say what it newly needs.

Each plugin brings its own instructions, such as the settings it needs: look in its README or on its
download page. Install only plugins you trust (see [Trusting plugins](#trusting-plugins-official-and-sandboxed)).

## A plugin that can't be read

A folder that isn't a working plugin, or holds a plugin with the same name as another folder's, never
stops PaperStack from starting: it is listed as "Can't be read" with every problem, and a plugin built
for another PaperStack version as "Doesn't fit this PaperStack". Both are also written to the log:

```sh
docker compose logs api
```

## Trusting plugins: official and sandboxed

A plugin can add buttons, menu items and sections to PaperStack's pages. Buttons and menu items
show for every plugin: PaperStack draws them itself. Sections show in one of two ways. An **official** plugin, one PaperStack ships (OCR, and the examples Auto-tag and Hello)
whose screens are byte for byte the copy this PaperStack was built with, shows its sections inside
PaperStack's page; its row and page carry an "Official" badge. Every other plugin (a community
plugin such as Word count, your own, or an edited copy or look-alike of an official one, which
shows "Not the official copy") shows its sections **sandboxed**: each in a locked-down frame that
can't read the page around it, the person's sign-in or anything on any server, and that reads only
what both the person looking and the plugin may see. PaperStack alone decides which way a plugin's
screens show; no plugin can choose. A sandboxed section that hangs, crashes or won't load breaks
only its own box, with Wait and Reload; the rest of the document page keeps working.

To change a plugin's screens, do as for its code: replace its folder, then
`docker compose restart api worker`. Open pages pick up the new screens on their next full load;
the web container never needs a restart.

> **Warning:** an official plugin's screens run inside PaperStack's own page, so they can reach
> whatever the person signed in can reach there: read and change the documents, folders and settings
> that person may. Only plugins PaperStack ships, unchanged, get this trust.
>
> A plugin that isn't official and is stuck in an endless loop can still hang the whole page it
> shows on in some browsers (the browser offers to stop the page). If that happens, turn the
> plugin off from the plugins list: go to Settings → Plugins, open the plugin's ⋯ menu in its row
> and pick "Turn off…". The list itself draws no plugin screens, so it keeps working; don't open
> the plugin's details or the Settings tab of its page first, where its settings section would
> run. Its page's Turn off button works too, from any other tab. Or turn it off
> [from a terminal](#turn-a-plugin-off-from-a-terminal).

## Turn a plugin off from a terminal

If a plugin misbehaves and you can't use the browser, turn it off from the server:

```sh
docker compose exec api paperstack plugin disable word-count --as sara@example.com
```

Whoever runs the server can do all of the plugin work from a terminal, without signing in: see
[The paperstack command](command.md).

## The official plugins: OCR and AI

PaperStack ships two official plugins built into its api image: **OCR**, which reads the words in each
new JPG and PNG image with Tesseract so search finds scans, photos and screenshots by them, and **AI**
(below), which suggests a title and a description for each new document. Neither needs a folder or a
`compose.yaml` change: after pulling the image each shows in Settings → Plugins as available, marked
"Official"; install it and turn it on there, approving the `documents:write` scope it asks for.
OCR's "Read documents not read yet" command reads the documents uploaded before it was on. Both are
versioned with PaperStack (OCR in PaperStack 0.11.0 is 0.11.0) and the programs OCR runs ship in the
same image. A folder named `ocr` or `ai` in your plugins folder can't replace them: that folder is
listed as "Can't be read".

## OCR languages

OCR reads in the languages ticked under Languages on the Settings tab of OCR's page (Settings →
Plugins → OCR; English unless you change it). Five languages are built into the image: English, German, French, Spanish and Italian.
Tick only the languages your documents are written in, at most 3: each extra language makes reading
slower and can make it less accurate.

To add another language, copy its Tesseract `.traineddata` file, named by its language code (for
example `pol.traineddata` for Polish), into the `ocr-languages` folder next to `compose.yaml` (set
`OCR_LANGUAGES_FOLDER` in `.env` to use another one), then restart the worker, which reads the folder:

```sh
mkdir -p ocr-languages
cp pol.traineddata ocr-languages/
docker compose restart worker
```

Get the files from Tesseract's own sets on GitHub: `tesseract-ocr/tessdata_fast` (smaller and
faster) or `tesseract-ocr/tessdata_best` (more accurate, slower); either works. The folder is
mounted read-only into the worker, which reads it, and into the api for backups; an empty or missing
folder is fine. You can tick a language
before its file is there, but until it is, each document OCR reads fails with "Polish isn't
installed on this server" in its OCR section: the language is ticked but no file for it was found.
Add the file, restart the worker and press "Run OCR again" on the document.

How to read documents again after you change the languages is on the User guide's
[Scanned documents and OCR](../user/ocr.md) page.

## Connect an AI provider

AI needs a provider to send each document's text to. Set it up on the Settings tab of AI's page
(Settings → Plugins → AI), then press "Test connection" in its Connection box:

- **Provider "OpenAI"** (the default): paste your OpenAI API key. Each document's file name and its
  first 20,000 characters of text (its own words, then OCR's) are sent to OpenAI, so with a cloud provider that text leaves your
  server.
- **Provider "Other OpenAI-compatible server"**: a server you run yourself, such as Ollama, or
  another service that speaks OpenAI's Chat Completions API. Type its address up to `/v1` (for
  example `http://ollama:11434/v1`) and the model's name; a key is often not needed. With Ollama the
  text never leaves your network. Ollama's default context (4,096 tokens) is too small for a long
  document: raise it to at least 8,192 (`OLLAMA_CONTEXT_LENGTH`). The model must support checked
  (structured) answers.

When something is missing or wrong (no key, a refused key, an address that can't be reached), the
document's AI section says so plainly, and Owners and Admins get a link to the settings.

Each document is one request to your provider, which it may charge for, and at most 2 are sent at
once; the rest wait their turn. What AI suggests and how people accept it is on the User guide's
[AI suggestions and automatic fills](../user/ai-suggestions.md) page. The AI settings can also be
changed from the command line:

```sh
docker compose exec api paperstack plugin settings ai --set title=fill --set tags=fill --set fields=fill --as sara@example.com
```

## How much a plugin may use

Each plugin runs in its own process in the worker. Two settings in `.env` keep a busy plugin in its
place:

- `PLUGIN_MEMORY_MB`: the most memory each plugin's process may take, in MB (256 unless you set it; 64
  is the least). A plugin that needs more is stopped and started again on its next piece of work.
- `PLUGIN_JOB_CONCURRENCY`: how many background job items of one plugin run at once, counted across
  all workers (2 unless you set it). Each plugin has its own count, apart from thumbnails and file
  texts, so a busy plugin never holds those up.

## Plugin secrets

A plugin can keep secrets, such as an API key for an outside service. An Admin enters them in the
plugin's settings, or you set one from a terminal with `paperstack plugin settings <name> --secret
<key>` (see [Plugin settings from a terminal](command.md#plugin-settings-from-a-terminal)). Secrets
are locked in the database with the secrets key; how to keep that key safe is on the
[Security](security.md#the-secrets-key) page. A backup holds the secrets only locked, never the key:
keep the key apart, as [Keep these apart from your backups](backups.md#keep-these-apart-from-your-backups)
says.

PaperStack shows `[secret]` in place of a plugin's secrets in everything it writes about the plugin's
runs, but it can't stop a plugin's own code from sending a secret it was given elsewhere. So install
only plugins you trust with it.

## Plugin data and your database

A plugin that keeps data of its own gets its own PostgreSQL schema (such as `plugin_auto_tag`) and two
database logins of its own (`plugin_auto_tag_owner` and `plugin_auto_tag`), made when it is first
installed. Their passwords are worked out from the secrets key, so there is nothing more to keep:
`paperstack backup` holds every plugin's schema with the database, and a restore makes the logins
again (see [Backups](backups.md)). With `compose.yaml` there is nothing to do. On a PostgreSQL server of your own:

- **PaperStack's database login must own its database and be allowed to create logins**
  (`CREATEROLE`), for example `ALTER ROLE paperstack CREATEROLE;`. Without it, installing such a
  plugin fails and the api log says why.
- **Only PaperStack's own login and its plugin logins may connect to PaperStack's database**, and only
  PaperStack's login may use its `public` schema. The first such install takes those rights away from
  everyone else (PostgreSQL gives them to every login by default), so grant them again to any other
  login of yours that reads PaperStack's database, such as a reporting login.
- **On a server shared with other databases**, PostgreSQL lets every login connect to a database
  unless its owner says otherwise, plugin logins included. Run
  `REVOKE CONNECT ON DATABASE <name> FROM PUBLIC;` on those databases to keep plugin logins out.

## Example plugins

The other plugins in this repo's `plugins` folder are examples, never in the image. To try one, copy
it in: "Hello" (`plugins/hello`) says hello
in the worker's log, and "Auto-tag by file type" (`plugins/auto-tag`) tags each new document and
new version by its file type (PDF, Image, Word, Spreadsheet or Text; its settings rename those
tags or switch tagging off), asking for the
`documents:write` and `tags:write` scopes. "File PDFs into a folder" (`plugins/pdf-folder`) needs
Auto-tag by file type 1.0.0 or later: it moves each document tagged "PDF" into a "PDFs" folder
(both names are its own settings), asking for `documents:write` and `folders:write`; it can't be
turned on until that Auto-tag is on. "Word count" (`plugins/word-count`), a community plugin
rather than an official one, counts the open document's words in a section of its details panel,
asking only for `documents:read`. Build it, then copy its `manifest.json`, `package.json`
and `dist` folder into a folder of the same name in your plugins folder, restart as above, and
install and turn it on in Settings → Plugins:

```sh
# In a copy of this repo:
pnpm install && pnpm --filter @paperstack/plugin-auto-tag build
# Next to compose.yaml:
mkdir -p plugins/auto-tag && cp -r <repo>/plugins/auto-tag/{manifest.json,package.json,dist} plugins/auto-tag/
```

Each example is also a template to copy for a plugin of your own: it is built only on the public
plugin SDK (`@octabyte-io/paperstack-plugin-sdk`), which PaperStack supplies when it runs the plugin.
