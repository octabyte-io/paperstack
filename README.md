# PaperStack

PaperStack is source-available (Fair Source) under [FSL-1.1-ALv2](LICENSE), not open source: you may use it, change it, run it for your organization or hire someone to run it, but you may not sell it as a hosted service.
Each release becomes Apache-2.0 two years after it comes out.

PaperStack keeps your organization's documents in one place you run yourself: upload files, sort them
into folders, tag them and find any of them again with search, OCR and AI suggestions.
It runs on your own server with Docker Compose, and plugins add what your organization needs.

## Try it

1. Download `compose.yaml` and `env.example` from a release on this repository's releases page into
   a new folder, and save `env.example` as `.env`.
2. Set `SECRETS_KEY` in `.env` to a new key made with `openssl rand -hex 32`, then start PaperStack:
   `docker compose up -d`.
3. Open http://localhost:3000 and follow the setup page. The setup code it asks for is in the api's
   log: `docker compose logs api | grep "Setup code"`.

To move to a newer version later, follow [Upgrading](docs/guide/server/upgrading.md).

Metrics and error reports are off by default and never send document data; see
[Monitoring](docs/guide/server/monitoring.md).

## Guides

- [User guide](docs/guide/user/README.md): for everyone who uses PaperStack in the browser, and for
  the Owner and Admins running their organization.
- [Server guide](docs/guide/server/README.md): for whoever installs and runs the PaperStack server.
- [Developer guide](docs/guide/developer/README.md): for developers who build plugins or write
  scripts that call PaperStack's API.

## Help and contributing

- Something broken, or an idea: open an issue.
- A security problem: report it in private, as [Security policy](SECURITY.md) says.
- A change of your own: read [Contributing](CONTRIBUTING.md).
- Where PaperStack is going: [Roadmap](docs/roadmap.md).

## License

Copyright 2026 OctaByte. Some parts, such as the tools for building plugins and the example plugins, use other licenses than the one above.
[Licensing](docs/guide/licensing.md) explains what you may do, which license each part uses, the plugin rules, contributing and the third-party notices.
