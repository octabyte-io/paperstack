# The app links to the guides on GitHub at its own release tag

From v1.0, the User guide, the Server guide and the Developer guide are read on GitHub, as the Markdown files in `docs/guide/` at the release tag of the running install, such as `https://github.com/octabyte-io/paperstack/blob/v1.0.0/docs/guide/user/search.md`. The app builds every guide link from one base address in one place: the repository plus `v<version>`. So a link always shows the guide for the version Sara is running, and it needs no website, no domain and no extra CI (Actions run only on a published release). The links keep working as long as the repository keeps the name `octabyte-io/paperstack` and every release keeps its tag.

The user menu gets a "User guide" item next to "API docs". It is shown to every role and opens the User guide's start page in a new tab. A short, chosen list of screens where people get stuck, such as settings, plugins, OCR languages, the access panel and the audit log, gets a small "Learn more" link to the matching page and section. A test checks that every link's target page and section exists, so renaming a page can't leave a dead link in the app.

## Considered Options

- **A website built from the same Markdown (VitePress on GitHub Pages, deployed once per release)**: it looks nicer, but it is more to build and deploy for v1.0. Because every link comes from one base address, moving to a website later is a one-line change.
- **Served by the install itself, like `/api/docs`**: it always matches the version and works offline, but it means building and maintaining a Markdown viewer in the app. The Server guide must be readable before anything is installed anyway, so GitHub is needed regardless.
- **A "?" on every screen**: mostly noise, and many more links to keep correct.

## Consequences

- An installed version's links point at its tag forever. Renaming or deleting the repository, or deleting a release tag, breaks the guide links in every install of that version.
- Images and links inside the guides must work on GitHub as-is: relative `.md` links and relative image paths.
