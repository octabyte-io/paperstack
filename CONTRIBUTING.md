# Contributing to PaperStack

Thank you for helping. Fixes, features, docs and plugins are all welcome, from a typo to a new screen.

Found a security problem? Report it in private, as the [security policy](SECURITY.md) says, never in a
public issue.

## How to contribute

1. For anything bigger than a small fix, open an issue first and say what you plan, so that we can
   agree on the approach before you spend time on it.
2. Fork the repository and make your change on a branch of your fork.
3. Follow the [coding standards](CODING_STANDARDS.md) and the area file they point to (api, web or
   shared packages), and use the words in the [glossary](GLOSSARY.md). Every change comes with a test
   for the behaviour it adds, changes or fixes.
4. Run the app while you work: `pnpm install`, then `pnpm dev` (it starts Postgres, Valkey and
   Mailpit in Docker, then the api, the worker and the web app).
5. Run `pnpm check` and make it pass; the pre-push hook runs it too. On macOS it runs its checks in a
   Linux container, so it needs Docker Desktop running. The coding standards list what it needs on
   your computer.
6. Open a pull request against `main` that says what the change does and why. GitHub runs the same
   checks on it (about 10 minutes); a failed one shows on the pull request.

Building a plugin for your own PaperStack does not need any of this: the
[Developer guide](docs/guide/developer/README.md) shows how.

## Labels

Issues carry a few labels, so it is clear what each one is and who can pick it up. GitHub does the
rest: sub-issues link a spec to its tickets, "blocked by" records order, the assignee is whoever is
working on it, and closing as "Not planned" or "Duplicate" says why it closed. Only a maintainer sets
`plan`, `question`, `spec`, `agent` and `human`.

| Label              | Meaning                                                                 |
| ------------------ | ----------------------------------------------------------------------- |
| `bug`              | Something is broken.                                                    |
| `enhancement`      | A feature idea, before it is planned.                                   |
| `plan`             | The plan of a large feature, whose questions are its sub-issues.        |
| `question`         | One open decision inside a large feature's plan.                        |
| `spec`             | An approved spec; its tickets are its sub-issues.                       |
| `agent`            | A ticket ready to build, small and fully specified.                     |
| `human`            | A ticket only a maintainer can do (accounts, secrets, a check by hand). |
| `needs-info`       | Waiting on whoever reported it.                                         |
| `documentation`    | Docs only.                                                              |
| `good first issue` | A good place to start.                                                  |
| `help wanted`      | Contributions especially welcome.                                       |

## The contributor agreement

Before your first pull request can be merged, you sign the contributor agreement. Its full text is in
`CLA.md`, next to this file.

- **Once.** On your first pull request, the CLA Assistant bot posts a comment with a link. You read
  the agreement and sign it with one click, using your GitHub account. Until you sign, the bot marks
  the pull request as not ready to merge. After that, your later pull requests need nothing more.
- **Everyone outside OctaByte signs**, even for a one-line fix.
- **Exempt:** OctaByte staff and contractors, whose work already belongs to OctaByte through their
  contracts, and the dependency bots Renovate and Dependabot.
- **One agreement covers the whole repository:** the core, the public npm packages, the official
  plugins and everything else in it. You never sign twice.
- **You keep the copyright** of your work. The agreement gives OctaByte a broad license to it, so
  that OctaByte can offer it under other terms, including a paid license, and can change the license
  later. It also holds a patent license, and you confirm that your employer, if it has rights to your
  work, allows the contribution.

What each part of PaperStack is licensed under is on the [Licensing](docs/guide/licensing.md) page.

## For maintainers: how the contributor agreement bot is set up

The bot is the hosted CLA Assistant. It is set up by hand, once per repository:

1. Sign in to the hosted CLA Assistant at cla-assistant.io with the GitHub account that owns the
   repository. It runs on its own servers, not in GitHub Actions, so it does not use the Actions
   budget.
2. Link the repository to the agreement: give CLA Assistant the exact text of `CLA.md` (it
   keeps the agreement in a GitHub gist, so paste `CLA.md` into a new gist and link that gist).
3. Fill its allowlist with the OctaByte staff and contractors' GitHub accounts, and with
   `renovate[bot]` and `dependabot[bot]`.
4. In the repository's branch protection for `main`, make the bot's `license/cla` status check
   required, so that an unsigned pull request cannot be merged.
5. Open a test pull request from an account outside the allowlist and check that the bot asks for a
   signature and blocks the merge until it gets one.

Whenever `CLA.md` changes, update the gist to the same text right away. CLA Assistant then asks
contributors to sign the new version, and the repository history keeps the old one.
