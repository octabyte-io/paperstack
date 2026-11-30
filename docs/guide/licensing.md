# Licensing

PaperStack is source-available (Fair Source), not open source. Its core is licensed under the
Functional Source License 1.1 with Apache 2.0 as its future license (FSL-1.1-ALv2), with OctaByte as
the licensor: "Copyright 2026 OctaByte". The full text is in the [LICENSE](../../LICENSE) file at the
root of the repository, and every PaperStack shows it, without signing in, on its Licenses page at
`/licenses` (the "Licenses" link at the foot of the sign-in page) and as plain text at
`/license.txt`. A few parts, such as the tools for building plugins, have licenses of their own,
listed below.

This page explains in plain words what the licenses let you do. The license texts themselves are
what count.

## What you may and may not do

You may:

- use PaperStack, for free, for yourself or for your organization, on your own servers or on servers
  you rent;
- read and change its code, and run your changed copy;
- hire someone, such as an IT company, to set up and run PaperStack for your organization;
- sell setup, consulting, training and support for PaperStack, for example as a consultant who
  installs it for clients and helps them use it;
- build plugins for it, and sell them (see [Plugins](#plugins)).

You may not:

- sell PaperStack, or a changed copy of it, as a hosted service, where other people or companies pay
  you to use a PaperStack you run for them;
- sell any other product or service built on PaperStack's code that does the same as PaperStack, or
  much the same, in its place.

For example, a law firm may run PaperStack for its own staff, and may pay a local IT company to run it
on the firm's server. That IT company may not open a website where any business signs up and pays a
monthly fee to use a PaperStack it hosts.

**Each release becomes Apache-2.0 two years after it comes out.** From that day, that release's code
may be used under the Apache License 2.0, which allows everything above, including selling it as a
hosted service. Newer releases stay under FSL-1.1-ALv2 until their own two years have passed.

## Which license each part uses

Every part that ships on its own carries its license in its own `LICENSE` file, and every
`package.json` names its license. Everything without a `LICENSE` file of its own is covered by the one
at the root. A test keeps this table true to the real `license` fields and `LICENSE` files.

| Part                                                                                                                                                                                                                                   | LICENSE file                                                                        | `license` field                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------- |
| The repository root (covers the apps, the private packages, the docs and the Docker images)                                                                                                                                            | FSL-1.1-ALv2, licensor OctaByte, "Copyright 2026 OctaByte"                          | `FSL-1.1-ALv2`                  |
| The api and web apps (`apps/api`, `apps/web`) and every other package in `packages/*`, all private                                                                                                                                     | none (covered by the root)                                                          | `FSL-1.1-ALv2`                  |
| The four public npm packages: the Plugin SDK (`@octabyte-io/paperstack-plugin-sdk`), the api client (`@octabyte-io/paperstack-api-client`), the plugin dev tools (`@octabyte-io/paperstack-plugin-dev`) and `create-paperstack-plugin` | Apache-2.0, "Copyright 2026 OctaByte"                                               | `Apache-2.0`                    |
| The official plugins (`plugins/ai`, `plugins/ocr`)                                                                                                                                                                                     | FSL-1.1-ALv2, licensor OctaByte                                                     | `FSL-1.1-ALv2`                  |
| The example plugins (`plugins/hello`, `plugins/word-count`, `plugins/auto-tag`, `plugins/pdf-folder`)                                                                                                                                  | MIT-0                                                                               | `MIT-0`                         |
| The files the plugin scaffold writes into a new plugin (its template folder, `packages/create-paperstack-plugin/template`)                                                                                                             | MIT-0, in `LICENSE-template` next to the template folder; no LICENSE file inside it | `UNLICENSED` (the new plugin's) |

The public npm packages are Apache-2.0 so that anyone may build any kind of plugin or script on them,
closed or paid. The example plugins and the files the scaffold writes are MIT-0, so code you copy from
them to start a plugin is yours, with no notice to keep. A new plugin made by the scaffold starts as
`"license": "UNLICENSED"` (all rights reserved) with no LICENSE file, until you choose its license.

## Plugins

A plugin you write is yours. It may:

- use any license you like, or none;
- be closed source;
- be sold;
- be shared or sold on its own, apart from PaperStack;
- call an outside service you run, for example your own paid AI or e-signature service.

None of this needs permission from OctaByte. There are only two limits:

- **Core code stays under the core license.** The Plugin SDK and the other public packages are
  Apache-2.0, including the code they ship. If you copy other PaperStack code into your plugin, beyond
  what those packages ship, that copied code stays under FSL-1.1-ALv2.
- **A plugin never changes the core's terms.** PaperStack itself stays under FSL-1.1-ALv2 whatever
  plugins run in it. Wrapping PaperStack in a plugin, or a plugin in PaperStack, does not make selling
  PaperStack as a hosted service allowed.

Before you share a plugin, choose its license: add a `LICENSE` file with its text and name it in the
plugin's `package.json` (for example `"license": "MIT"`), in place of `UNLICENSED`.

## Contributing and the contributor agreement

Fixes, features, docs and plugins are welcome. [CONTRIBUTING.md](../../CONTRIBUTING.md) explains how
to send a change.

Before your first pull request is merged, you sign the contributor agreement once, with one click,
when the CLA Assistant bot asks on your pull request. Its full text is in [CLA.md](../../CLA.md). You
keep the copyright of your work and give OctaByte a broad license to it, so that OctaByte can offer it
under other terms, including a paid license, and can change the license later. One agreement covers
the whole repository: the core, the public npm packages and the official plugins. OctaByte staff and
contractors and the dependency bots Renovate and Dependabot don't sign.

## Third-party notices and source

PaperStack is built on other people's software: npm packages, fonts, and Linux programs such as
Poppler and Tesseract. Much of it is open source. Their licenses are listed in the third-party
notices, a `THIRD-PARTY-NOTICES.txt` file made from what actually ships in each build. For every
component it gives the name, version, license, copyright line and full license text, and any notice
text the component asks to be shown.

- Each PaperStack Docker image carries its own `THIRD-PARTY-NOTICES.txt`, and PaperStack's public
  Licenses page links to both images' notices, so you can read them without signing in. In the
  app, About PaperStack in the user menu links to them as "Open-source software used". The api
  image's file sits at `/app/THIRD-PARTY-NOTICES.txt` and anyone can read it at
  `/api/third-party-notices.txt` on your PaperStack's address. The web image's file also sits at
  `/app/THIRD-PARTY-NOTICES.txt`, covers the code every browser receives too, and anyone can read
  it at `/third-party-notices.txt`.
- The Plugin SDK's npm package carries a `THIRD-PARTY-NOTICES.txt` for the outside code it bundles.

The source code of every GPL, LGPL and MPL component in a release is in one archive,
`paperstack-<version>-third-party-source.tar.gz`, attached to that release on the repository's
releases page. The notices and the Licenses page point to the archive for their own version, and
anyone may download it at any time without asking.
