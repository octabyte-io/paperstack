# Roadmap

Where PaperStack is going. It says what and roughly in which order, never when, and it can change.

## What 1.0 holds

The self-hosted edition: an organization runs it with Docker Compose, manages its documents as a team, and extends it with plugins built on the public Plugin SDK.

- Documents with versions, folders, tags, custom fields, previews and thumbnails
- Search by name, tags, fields and the text inside a file
- People, roles, access per folder and document, and an audit log
- A public API with access tokens, and events
- Plugins, with OCR and AI as official ones
- Export, backup and restore, upgrades, logs and metrics
- User, Server and Developer guides

What plugins and scripts can rely on through 1.x is on the Developer guide's [New PaperStack versions](guide/developer/new-paperstack-versions.md) page.

## After 1.0

In rough order:

- Webhooks, sharing inside and outside the organization, and email notifications
- Plugins that run outside PaperStack
- E-signature, workflow, Google Drive and Dropbox plugins
- Questions answered from documents, search by meaning, single sign-on and second-factor sign-in, DOCX and XLSX previews, virus scanning and resumable uploads
- A plugin marketplace
- PaperStack Cloud, a hosted edition

## What stays true

- A self-hosted install holds one organization.
- The web app only talks to the api, never to the database.
- Every version starts with `docker compose up` and upgrades from the version before it.

To suggest something, open an issue, as [Contributing](../CONTRIBUTING.md) says.
