# A plugin's screens show natively only when it is official and its UI files are the copy this PaperStack built

A plugin's buttons, menu items and panels show directly in the web app, in the Frost look with the shared UI components, only when it is an **official plugin**: its name is on a fixed list in PaperStack's own code and its UI files match the fingerprint this PaperStack worked out when it was built. Every other plugin is not official, and its screens show sandboxed once the sandbox exists. The fingerprint covers only the UI files, not the server code, manifest or settings, because server code is already trusted on self-hosted (see "Plugin code runs only in the worker, each plugin in a process of its own") and trust here decides only how screens show. Fingerprints are worked out from the repo's own `plugins/` folder whenever PaperStack is built, so `pnpm dev`, tests and the smoke test treat the copy being edited as official, and a released image keeps the fingerprints of what that release built.

Being official changes nothing else: an official plugin still asks for scopes, still needs the admin's approval, still runs in its own worker process, and its plugin token can still do only what its scopes allow. Permissions are enforced on the server, apart from how the screens show.

For now there are only these two groups, official and not official. The spec's "approved third-party" group and the marketplace's trust levels only mean something once a marketplace or a Cloud review stands behind them, so they wait until after v1.0. The official list holds the examples the PaperStack team keeps in the repo, "Auto-tag by file type" and "Hello"; they stay unshipped examples (see "The auto-tag example asks for documents:write..."), and an unchanged copy of one put in the plugins folder is official, while an edited copy is not.

## Limits

- A plugin's buttons and menu items carry no plugin code (PaperStack draws them from the manifest), so they show for every plugin, official or not. Until sandboxed screens exist, a plugin that isn't official shows no section.
- Settings → Plugins shows an "Official" badge on an official plugin's row and page. A plugin with an official name whose UI files don't match shows "Not the official copy" and is treated like any other plugin.

## Considered Options

- **The name alone**: anyone could drop a look-alike "ocr" into the folder and get every signed-in person's session in the browser.
- **A publisher field and a signature** (as Grafana does): the same protection, but with signing keys to keep, rotate and use in every release.
- **The admin ticks "trust" per plugin**: one careless click hands a stranger's screen code the session of everyone who opens a document, which is far more than the server code already gets.
- **Everything in the plugins folder is trusted** (the stance for server code): then a community plugin could never be sandboxed, which is the point of sandboxed screens.

## Consequences

- A company's own in-house plugin shows sandboxed, not natively; letting an admin approve one can be added later as a third group without undoing this.
- How official plugins reach a customer's install is decided in "Official plugins are built into the api image, in a second read-only plugins place, versioned with PaperStack": OCR joins the official list and ships in the image, and the examples stay unshipped.
