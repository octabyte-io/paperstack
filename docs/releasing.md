# Releasing

How the maintainer makes a PaperStack release.

## Every release

First, if the AI plugin's provider code (`plugins/ai/src/ai-provider.ts`, `provider-error.ts`, `openai-compatible-provider.ts`, `fits-schema.ts`) or what it asks (`title-and-description.ts`, `suggested-tags.ts`, `suggested-fields.ts` and the field value rules it checks answers with) changed since the last release, run the by-hand provider script once against OpenAI and once against Ollama: `OPENAI_API_KEY=sk-… pnpm --filter @paperstack/plugin-ai try-provider openai`, then, with Ollama running on this computer, `pnpm --filter @paperstack/plugin-ai try-provider ollama`. Each prints a title, a description, the suggested tags (each existing or new) and the field values kept once checked, for a sample invoice, a small sample tag list and the demo's fields (Invoice Number, Invoice Date, Due Date, Customer, Total) with a small select field; `pnpm check` and CI only ever talk to the fake AI server.

Then make the User guide's pictures again, so they show this release's screens: on an up-to-date `main`, with Docker running and Chromium for Playwright installed (`pnpm --filter @paperstack/web exec playwright install chromium`), run `pnpm guide-shots`. It builds the images, starts a fresh install of its own (Compose project `paperstack-guide-shots`, web on port 3990), fills it with the same sample data every time ("Northwind Dental", Sara as Owner), photographs every picture a User guide page names in light and dark at 1280×800 into `docs/guide/user/images/`, and removes the install. Dates and addresses on screen are replaced by fixed ones, so an unchanged screen gives the same file and only the changed pictures show in `git status`: commit them to `main` before `pnpm release`. `--no-build` uses images already built; `GUIDE_SHOTS_CHROMIUM=<path>` takes another Chromium. A new picture is a `<picture>` tag on its page (a dark `<source>`, a light `<img>` with plain alt text) and a scene in a `*.shots.ts` file in `apps/web/browser-tests/`; `pnpm check` only checks that every picture a page names exists and every file in the images folder is used. A feature that changes a pictured screen need not shoot it again at once: this step catches up.

1. On an up-to-date `main`, run `pnpm release <version>` (for example `pnpm release 0.8.0`; add `--dry-run` to see what it would do). It sets the version in every `package.json`, as the version and `paperstack` range of OCR (`plugins/ocr`, built into the api image and versioned with PaperStack) and in `compose.yaml`, renames **Next release** in [Extra steps by version](guide/server/upgrading.md#extra-steps-by-version) on the Server guide's Upgrading page to the version (writing "Nothing to do by hand." when it has no step) and adds a fresh empty **Next release** above it, commits, tags `v<version>`, pushes both and creates a draft GitHub Release with drafted notes. The notes' Upgrade steps say to take a backup and upgrade as usual, linking the Upgrading page at the release tag, copy the version's steps from the page (their links pointing at the tag too), and point whoever skips versions to Extra steps by version. `--dry-run` also shows the page change.
2. Tidy the notes on GitHub and publish the release. Publishing starts the release workflow (`.github/workflows/release.yml`): check, breaking changes, build, the SDK test utilities check (`pnpm sdk-testing-check`: the packed SDK and api client installed into an empty folder with only npm, a tiny plugin with plugin data tested under Vitest, Jest and `node:test`, the missing-PGlite message, no private `@paperstack` name in the packed SDK, its `THIRD-PARTY-NOTICES.txt` in the tarball, and `LICENSE` and `"license": "Apache-2.0"` in both tarballs; runnable on a laptop with Node 24 and npm), the license gate (`pnpm license-gate <image>...`: Trivy, at a pinned version, scans both amd64 images and fails naming each package whose license is not on `scripts/license-allowlist.txt`; adding a license there is a licensing decision, with its reason beside it; runnable on a laptop with Docker and the images built), the third-party source archive (`pnpm third-party-source --repository <owner/name> --version <version> <image>...`: writes `paperstack-<version>-third-party-source.tar.gz` with the exact upstream source of every GPL, LGPL and MPL component both images' notices list: each Alpine package's aport at the commit it was built from with every file it builds from, checked against its APKBUILD's checksums, sharp-libvips' build recipe with every file it downloads, and the tarball any other copyleft npm package (a copy Next.js compiles into itself included) published, checked against the registry's checksum; it fails naming a copyleft component it knows no source for, or notices that point anywhere but this archive's release asset; runnable on a laptop with Docker, curl and the images built), smoke, the scaffold check (`pnpm scaffold-check`: a plugin scaffolded, type-checked and built from the packed packages (each holding `LICENSE` and saying `"license": "Apache-2.0"`) on a private npm server, then run under `paperstack dev` on the images just built, reloaded both ways and its "Say hello" clicked in Chromium; runnable on a laptop with Docker, the api and web images of this version built locally and Chromium installed), the upgrade check (`pnpm upgrade-check`: the previous published GitHub Release started from its attached `compose.yaml` on its pulled images, with Auto-tag built from that release's sources in its plugins folder, filled through the api (people, folders and access, versions, fields, tokens, OCR, AI and Auto-tag), switched to today's `compose.yaml` on the images just built under the same Compose project name, the api's snapshot before and after compared, then roles, access, tokens, the AI secret, search, a new upload and the upgrade's log lines checked and the saved file texts and thumbnails proven not made again; skipped with "No earlier release: upgrade check skipped" when there is none; runnable on a laptop with Docker and a signed-in `gh`, where it builds this version's images first; `--no-build` uses those already built and `--from <version>` starts from any older release), push the images (each with an SPDX SBOM attached), attach `compose.yaml`, `.env.example` as `env.example` (GitHub renames a release file whose name starts with a dot) and the source archive (the notices and the Licenses page point to it), and last publish the public packages to npm at the same version: the api client (`@octabyte-io/paperstack-api-client`), the Plugin SDK (`@octabyte-io/paperstack-plugin-sdk`), which depends on it, the dev package (`@octabyte-io/paperstack-plugin-dev`, the `paperstack dev` and `paperstack build` commands) and last the scaffold (`create-paperstack-plugin`), so nobody can run a scaffold whose versions aren't on npm yet.
3. If the workflow fails, fix the cause and run it again. Pushing the images again is harmless, and the npm step skips a version npm already has. Never unpublish a version from npm: a broken one is replaced by the next patch.
4. From v1.0, commit this release's tiny real backup (ADR 0152), so every later version must restore it. On the release's tag (`git switch --detach v<version>`), with Docker running, `tesseract` installed and everything built (`pnpm install && pnpm turbo run build`), run `KEEP_RELEASE_BACKUP=1 pnpm --filter @paperstack/api exec vitest run src/backups/release-backups.test.ts`. It makes the tiny install with this release's code on the real api and worker (two documents, one with two versions, a tag, a field value, OCR text, AI suggestions, Auto-tag's records and AI's API key as a plugin secret), backs it up with `paperstack backup`, checks that the backup restores, and keeps it in `apps/api/src/backups/release-backups/<version>/`. Then `git switch main`, commit that folder and push. Never edit a kept backup, nor remove one during 1.x: `pnpm check` restores each one into the current version and checks its contents through the api.
5. Add this release's starting point to the upgrade walk (ADR 0132), so every later version is checked to keep what it left behind. On `main`, add one line at the end of `startingPoints` in `apps/api/src/testing/starting-points.ts`, named after the release (`v<version>`, for example `v1.0.0`): its last core migration and the last plugin migration of Auto-tag, OCR and AI, each the last file listed at the release's tag (`git ls-tree --name-only v<version> apps/api/drizzle/` and `plugins/<plugin>/migrations/`). Beside it write the line's fill, `apps/api/src/database/starting-points/v<version>/fill.sql`: plain SQL against that release's own tables adding what its new tables and columns hold (with a `files/` folder for any stored file it names), and what the fill made in `stage-fills.ts` or `stage-plugin-fills.ts` in the same folder as `starting-points.ts`. Run `pnpm --filter @paperstack/api exec vitest run src/database/upgrade-walk.test.ts`, commit and push. Never edit an earlier line or fill: each is the record of what that version left behind.

A hand-started run of the workflow (Actions → Release → Run workflow) checks and builds everything but pushes nothing, and only runs `pnpm publish --dry-run` for the public packages.

Each public package's npm dist-tag follows the image tag rule (`scripts/image-tags.ts`): `latest` only for the highest version; a late patch on an older line goes under `release-X.Y` (npm refuses a tag like `0.7`). A patch older than one its own line already has (`0.7.2` after `0.7.3`) goes under `release-X.Y.Z` (`release-0.7.2`), leaving `release-X.Y` on the newer one.

### Release candidates

A release candidate is a prerelease `X.Y.Z-rc.N` (for example `pnpm release 1.0.0-rc.1`), made the same way as a release, for trying a version out before it is final. `pnpm release` drafts its GitHub Release as a prerelease. Its notes list the steps under **Next release** on the Upgrading page, but it leaves the page as it is, so the final release still renames Next release to its own version. Its images get only their exact tag (`1.0.0-rc.1`, never `1.0`, `1` or `latest`) and its public packages go under the npm dist-tag `next` (never `latest`), so nobody gets it without asking for it. Release candidates promise nothing: everywhere a version is compared with the last release (the release notes' commits, the compatibility checks, the upgrade check, the image and npm tags of later releases), their tags are skipped, so `1.0.0` is compared with the last `0.x` release, not with its last rc. Other prerelease names (`-beta.1`, `-alpha`) are refused.

### Upgrade steps

An upgrade step is a hand step one PaperStack version needs beyond the usual upgrade, such as a setting that became required. Write it as one bullet under **Next release** in [Extra steps by version](guide/server/upgrading.md#extra-steps-by-version) on the Server guide's Upgrading page, in the same commit as the change that needs it:

- Start with **Before you start:** or **After it starts:**.
- Then say who it is for, when it isn't everyone (for example "if you keep a `compose.yaml` of your own").
- Then what to do, with the exact command or line in backticks.
- Then why.

Keep it to one or two sentences in plain words for someone who knows only Docker Compose: no "migrate", "env var" or "breaking". A version's steps are never cleared from the page, so whoever skips versions can read them all.

### API reports

Each public entry of the Plugin SDK (`.`, `/data`, `/manifest`, `/ui`, `/testing`) and of the api client (`.`, `/node`) has a committed API Extractor report in its package's `api-reports/` folder (`index.api.md` for `.`, else the entry's name), so every change to a public type shows in the diff. `pnpm check` rebuilds the reports from the built types and fails while one is out of date, or while a public export uses a type that isn't exported itself (export that type: it is then promised and shows in the report). Run `pnpm api-reports` to build both packages and refresh every report, then commit the changed reports with the change.

The reports are also compared with the last `v*` release's copies, declaration by declaration and line by line (in `pnpm check` and `pnpm breaking-changes`): a new declaration or member passes, and a removed or changed one fails, printing the old and the new line. Reports of `/experimental` entries are skipped, and so are the generated OpenAPI and event types, which oasdiff and the event catalogue check judge. When a flagged change is not a break (such as a new optional argument), copy its printed line into `allowed-breaks.txt` and end it with `Not a break, because …`.

### Allowed breaks

`allowed-breaks.txt` at the repo root lists, one line each, the changes this release makes on purpose to something PaperStack promises plugins and scripts; its header explains every kind of line. The compatibility checks compare each promised file with the last `v*` release's: `pnpm check` runs the ones that need no Docker (the event catalogue, the plugin manifest schema and the SDK and api client reports), and `pnpm breaking-changes` (in the release workflow) also runs oasdiff on `/api/v1`. The manifest schema check fails on anything the schema now accepts less of (a removed field or extension point, a new required field, a removed list value, a tighter limit, a changed pattern or type) and flags any change inside an `if`/`then`, `oneOf` or `allOf` rule for you to judge. Experimental parts are skipped everywhere: manifest schema parts marked `x-experimental`, catalogue entries marked experimental, `/experimental` entries' reports, and `/api/v1` operations marked `x-experimental`, which are taken out of both public API files before oasdiff runs. To excuse a flagged change, copy its printed line into the file and end it with the reason. Every check runs even when another fails, and each failure reads `<promise>: <exact place>: <what changed>`, then what to do. With no earlier release, or when it lacks a check's file, that check prints a notice and this release becomes its baseline. `pnpm release` copies its real-break and security-fix lines under the release notes' "Changes that may break plugins or scripts" heading ("None." when there are none; false alarms are left out) and adds "Deprecated" and "Experimental changes" headings for you to fill; clear the lines after the release.

`pnpm breaking-changes` also checks that the Developer guide's [New PaperStack versions](guide/developer/new-paperstack-versions.md) page has a line, under "Allowed breaks and deprecations", for every real-break and security-fix line of `allowed-breaks.txt` (false alarms change nothing, so they need none) and for every part marked deprecated in a promised file: an `/api/v1` operation with `deprecated: true`, a deprecated event version in the catalogue, a manifest schema part with `deprecated: true`, and an SDK or api client declaration or member tagged `@deprecated` in its report. Experimental parts are skipped. The line names the change in backticks the way the failure prints it (`GET /api/v1/documents`, `document.renamed v1`, `ui.toolbar`, `definePlugin`, `PluginContext.log`), then says the release and what to do instead. The page keeps its lines for good, newest release first, while `allowed-breaks.txt` is cleared after each release. This check runs only at release, not in `pnpm check`.

A real break (`Reason: …`) is excused only in a release whose major is higher than the last release's (2.0.0 after 1.x); within one major only a false alarm (`Not a break, because …`) or the security exception (`Security fix: …`) is accepted, and any other line fails the check. A changed event shape is never excused. The rule reads this release's version from the root `package.json`, which `pnpm release` sets.

## Before 1.0.0: fresh-reader walkthroughs

Before 1.0.0, and only then, each guide is followed from its start page by a fresh reader who has never seen PaperStack's code, until it passes. Run the walkthroughs once every v1.0 page is written, against a published `1.0.0-rc.1`: images on ghcr, the public npm packages under the `next` dist-tag (never `latest`) and the guides read at the `v1.0.0-rc.1` tag.

Each reader is a new cloud session (Opus 5.5) with no PaperStack repo, and with Docker, Node 24, Chromium and internet. Paste one prompt below as its first message, unchanged.

**Stuck points.** A stuck point is any place where the reader had to guess, had to retry, saw something different from what the guide says, or needed knowledge from outside the guide. Each is graded a **blocker** (the reader could not go on, or only by guessing) or a **snag** (the reader went on, but it cost time or doubt). A guide passes when its run has no blockers and every snag is fixed or accepted with a reason.

**After a run.** Open one GitHub issue per guide, named "Fresh-reader walkthrough: Server guide" (or User guide, or Developer guide), with one checklist line per stuck point from the reader's report, kept for the next rounds. Fix stuck points straight on `main`. Then a new reader (a new session, never the same one) runs that guide again: on the same rc if only docs changed, on a new rc (`1.0.0-rc.2`, with the prompt's tag changed to match) if app code changed. After three rounds without a pass, stop and ask the maintainer what to do. 1.0.0 is not released until all three guides pass.

### Server guide (Sara)

```text
You are Sara. You run servers with Docker Compose at a small company and are about to install PaperStack, a document system, for your office. You have never seen PaperStack before.

Read only the Server guide, starting at its start page:
https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.1/docs/guide/server/README.md
The guide pages only rule: you may read the pages in that guide folder and whatever those pages link to (other guide pages, release downloads, outside websites). Do not read PaperStack's source code, its ADRs, its issues or any other file in the repository, and do not clone it: doing so makes this run invalid. If the guide does not tell you something, that is a finding, not a reason to look elsewhere.

Install version 1.0.0-rc.1 wherever the guide says "the release you want". Do these, each only by what the guide says:
1. Install PaperStack and finish setup in Chromium, keeping files on the local disk.
2. Move the files to S3-compatible storage: run your own Garage S3 server next to PaperStack as the Storage page shows, and switch PaperStack to it.
3. Set up email: start Mailpit in Docker yourself as the mail server (not under test), send the test email, invite a person and check the invite arrives in Mailpit.
4. Make a backup, then restore it onto a second, empty install in another folder, and check the documents and the invited person are there.
5. Upgrade: install the newest 0.x release in a third folder, add a document, then upgrade it to 1.0.0-rc.1 and check the document is still there.
Skip HTTPS and the proxy: there is no domain name here.

Note every stuck point as you go: a place where you had to guess, had to retry, saw something different from what the guide says, or needed knowledge from outside the guide. Grade each a blocker (you could not go on, or only by guessing) or a snag (you went on, but it cost time or doubt).

Report at the end, in one message: first one line, "Server guide: passed" if you found no blockers, else "Server guide: not passed". Then one item per stuck point: blocker or snag, the guide page and the part's heading, what the guide said, what you did and what you saw instead, and what one sentence in the guide would have saved you. Then anything you finished only by luck.
```

### User guide (Ali, then the Owner)

```text
You are Ali, an office worker who files invoices and contracts, and later Sara, the Owner of your company's PaperStack, a document system. You have never seen PaperStack before and use it only in the browser.

Read only the User guide, starting at its start page:
https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.1/docs/guide/user/README.md
The guide pages only rule: you may read the pages in that guide folder and whatever those pages link to. Do not read PaperStack's source code, its ADRs, its issues or any other file in the repository, and do not clone it: doing so makes this run invalid. If the guide does not tell you something, that is a finding, not a reason to look elsewhere.

Setup, not under test: start a fresh install of version 1.0.0-rc.1 by following the Server guide's Install page (in the folder next to this guide) up to opening PaperStack in your browser, and make a small folder of sample files: a few PDFs (invoices and a contract), a photo, and one scanned page (a picture of printed text, with no text layer).

Then, in Chromium and only by what the User guide says:
1. As the Owner: set PaperStack up the first time, then invite Ali as a Member (no email is set up, so use the invite link).
2. As Ali: join by the invite, then upload the sample files, add a new version of one with a change note and go back to the older version.
3. As Ali: make folders and file the documents, add tags, fill in custom fields the Owner made (as the Owner, make two first: an invoice number and a date), and filter by them.
4. As Ali: find documents with search words, including a tag and a field, and find the scanned page by a word printed on it, through its OCR text.

Note every stuck point as you go: a place where you had to guess, had to retry, saw something different from what the guide says (words, buttons, pictures), or needed knowledge from outside the guide. Grade each a blocker (you could not go on, or only by guessing) or a snag (you went on, but it cost time or doubt).

Report at the end, in one message: first one line, "User guide: passed" if you found no blockers, else "User guide: not passed". Then one item per stuck point: blocker or snag, the guide page and the part's heading, what the guide said, what you did and what you saw instead, and what one sentence in the guide would have saved you. Then anything you finished only by luck.
```

### Developer guide (Maya)

```text
You are Maya, a TypeScript developer. Your company runs PaperStack, a document system, and you are building your first plugin for it. You have never seen PaperStack before.

Read only the Developer guide, starting at its start page:
https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.1/docs/guide/developer/README.md
The guide pages only rule: you may read the pages in that guide folder and whatever those pages link to (including the Server guide pages it points to). Do not read PaperStack's source code, its ADRs, its issues or any other file in the repository, and do not clone it: doing so makes this run invalid. Reading the types and doc comments of the npm packages the guide has you install is allowed, since the guide names them as its reference. If the guide does not tell you something, that is a finding, not a reason to look elsewhere.

This is a release candidate: its npm packages are under the next dist-tag, so wherever the guide says @latest, use @next. That one change is not a stuck point.

Then, only by what the guide says:
1. Follow Build your first plugin from the start through its tests and build.
2. Make the plugin's Plugin archive as the guide shows, and put it in a folder that stands in for a download place.
3. Install that archive on a PaperStack 1.0.0-rc.1 install as the Server guide's Plugins page says (start that install by the Server guide's Install page; the install itself is not under test), and check the plugin works there in Chromium.

Note every stuck point as you go: a place where you had to guess, had to retry, saw something different from what the guide says, or needed knowledge from outside the guide. Grade each a blocker (you could not go on, or only by guessing) or a snag (you went on, but it cost time or doubt).

Report at the end, in one message: first one line, "Developer guide: passed" if you found no blockers, else "Developer guide: not passed". Then one item per stuck point: blocker or snag, the guide page and the part's heading, what the guide said, what you did and what you saw instead, and what one sentence in the guide would have saved you. Then anything you finished only by luck.
```

## By hand, when export changes

Before v1.0, and in any release that changes export (anything under `apps/api/src/exports/`, or what it writes), open real export ZIPs the way people will, on real computers. The tests read every ZIP back with `yauzl`, which is kinder than the tools people use.

1. Get a smoke export ZIP: with the images of this release built, run the export pass alone, keeping its ZIP: `mkdir -p ~/export-check && SMOKE_EXPORT_KEEP=~/export-check WEB_PORT=3996 node scripts/smoke-export.ts`. It leaves `PaperStack export - Invoices 2026 - <date>.zip` there, holding an accented name (`Reçu café.jpg`, with its OCR text), a changed name (`Taxes: Q1.pdf` saved as `Taxes- Q1.pdf`, listed under Changed names in `READ ME.txt`), older versions and a `documents.csv` with an Amount field.
2. On Windows, double-click the ZIP in File Explorer and copy its folder out (Extract all). Check the accented and changed names show as `READ ME.txt` says, and that every file opens.
3. On macOS, double-click the ZIP so Archive Utility unpacks it (its entries are stored, with data descriptors after them). Check the same names, and that every file opens.
4. Open `documents.csv` in Excel (double-click it, on Windows and on macOS): the accents must read right (not `Ã§`), each field must have its own column (Amount after Tags), and no cell may be turned into a formula or a date it isn't.
5. Get a ZIP64 export (more than 65,535 files and folders): with Docker running and everything built, run `mkdir -p ~/export-check && KEEP_ZIP64_EXPORT=~/export-check pnpm --filter @paperstack/api exec vitest run src/exports/export-zip64.test.ts` (a few minutes). Open the `PaperStack export - Notes - <date>.zip` it leaves with 7-Zip on Windows and with The Unarchiver on macOS: both must unpack all 65,536 notes, the first holding `Note 1`. Then try Mac Archive Utility on it too and note in the release notes whether it opens it: `READ ME.txt` tells people with a ZIP64 export to use The Unarchiver or 7-Zip because it may not.

Delete `~/export-check` afterwards.

## By hand, once per public package: npm

The workflow publishes through npm trusted publishing, so no npm token is stored anywhere (ADR 0043). npm can't set that up for a package that doesn't exist yet, so these steps are done by hand, once for each public package, taking the packages in the order the workflow publishes them (the api client, the Plugin SDK, the dev package, then the scaffold) and the steps in this order:

1. Once only: on npmjs.com, create the `@octabyte-io` organization (free plan, public packages) and turn on two-factor authentication for the account.
2. Publish the first version by hand from a computer: `npm login`, then `pnpm install`, `pnpm --filter <package> build` and `pnpm --filter <package> publish --access public --no-git-checks`, where `<package>` is `@octabyte-io/paperstack-api-client`, `@octabyte-io/paperstack-plugin-sdk`, `@octabyte-io/paperstack-plugin-dev` or `create-paperstack-plugin`. Until this is done, the workflow's npm step fails on a published release, saying which package is not on npm yet, and publishes nothing after it. The scaffold has no scope, so its name can be taken by anyone: just before its first publish, check `npm view create-paperstack-plugin` still answers 404 (the name is free); if it is taken, stop and pick a new name before releasing. After publishing it, add it to the `@octabyte-io` organization's packages on npmjs.com so it is managed with the others.
3. Just before the first release the workflow should publish, add the trusted publisher in the package's settings on npmjs.com: GitHub Actions, organization `octabyte-io`, repository `paperstack`, workflow `release.yml`, with direct publish allowed (not only stage publish). Do it close to that release: npm drops a trusted publisher that hasn't published within two days.
4. In the package's settings, set Publishing access to "Require two-factor authentication and disallow tokens".

npm adds provenance to each version published from a public repository. A trusted publisher belongs to one repository: if the repository is ever made again, delete the trusted publisher and add it again, and check that `repository` in the `package.json` of `packages/api-client`, `packages/plugin-sdk`, `packages/plugin-dev` and `packages/create-paperstack-plugin` names it.
