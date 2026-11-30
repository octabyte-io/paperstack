# Each part carries its own LICENSE file, and third-party notices are generated from what ships

Every part that ships on its own carries its license's full, unchanged text in its own LICENSE file. The repository root holds FSL-1.1-ALv2 (licensor OctaByte, "Copyright 2026 OctaByte") and covers everything with no LICENSE of its own. The four public npm packages hold Apache-2.0. `plugins/ai` and `plugins/ocr` hold FSL-1.1-ALv2. The example plugins hold MIT-0. The scaffold's template files are MIT-0 through a `LICENSE-template` file kept next to `template/`, so it is never copied into a new plugin, which starts as `UNLICENSED` with no LICENSE file. Every `package.json` names its SPDX id, and private core packages say `FSL-1.1-ALv2`, not `UNLICENSED`. Both images carry the `org.opencontainers.image.licenses` label. A check in `pnpm check` keeps all of this in step, and source files carry no license headers.

The third-party notices are never committed. They are generated during every image build and every npm pack from what actually ships: npm license texts, Apache NOTICE texts, font licenses and the Linux packages' licenses. They ship in both images, in the SDK tarball (the only package that bundles outside code), and at a public address in the web app, because browsers get bundled code before anyone signs in. GPL and LGPL source is offered as a source archive attached to each GitHub release, not as a written "ask us" offer. At release, a license allowlist (Trivy) stops a release that contains an unlisted license, and each pushed image gets an SBOM.

## Considered Options

- **One root LICENSE that explains all the parts**: changes the FSL text that tools and lawyers recognise, and npm tarballs would ship without their own license.
- **Committed notices file**: changes with every dependency bump, and goes stale between bumps.
- **Written source offer, valid three years**: a promise to keep answering requests, instead of a download anyone can take.

## Consequences

- The README says, under its title, that PaperStack is source-available (Fair Source) under FSL-1.1-ALv2, not open source, with what you may and may not do. A short License section at the end links to the Licensing page. "Open source" is never said of PaperStack itself.
- An "About PaperStack" item in the user menu opens a floating panel for every signed-in user. It shows the version, the license name and its two-year Apache conversion, the copyright line, the full license text served by the app, and "Open-source software used" (the notices). The public pages' footer gains a "Licenses" link to the same notices. Plugin licenses are not shown.
- The docs get one Licensing page (what you may do, the parts table, the plugin rules, contributing, the notices and the source offer). It is `docs/guide/licensing.md`, linked from every guide's table of contents, the README and the About panel ("What the license means"), and a docs test keeps its parts table true to the real license fields and LICENSE files.

Reviewed by counsel before v1.0; changes: none.
