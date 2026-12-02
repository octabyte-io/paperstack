# Coding standards

These rules apply to every change in this repo, whoever writes it. Code review checks them. Each area adds its own rules:

- api: [docs/standards/api.md](docs/standards/api.md)
- web: [docs/standards/web.md](docs/standards/web.md)
- shared packages: [docs/standards/packages.md](docs/standards/packages.md)

## Rules

1. **Search before you write.** Before adding a function, component or type, look for one that already does the job and reuse it. If nothing fits, write the new one so it can be reused. Copied blocks of 10 or more lines fail the duplicate check (jscpd).
2. **No file over 500 lines**, not counting comments and blank lines (ESLint `max-lines`). This includes tests. Split by responsibility before you reach it.
3. **Every change tests the behaviour it changes.** Add or update a test for each behaviour you add, change or fix. Tests sit next to the code (`foo.ts` + `foo.test.ts`) and check behaviour from the outside (HTTP status and body, page content, exit codes), never private functions or framework internals. There is no coverage threshold; reviewers check this rule.
4. **`pnpm check` must pass before a change reaches `main`.** It runs format, lint, typecheck, test, the duplicate check, the unused-code check, the link check (every relative link and heading anchor in the repo's Markdown) and the license check (each part's LICENSE file, `license` field and image label, as ADR 0155 sets them). GitHub runs it on every pull request (`.github/workflows/checks.yml`, about 10 minutes), and every change reaches `main` through a pull request, so those checks are the gate that keeps `main` green; run it yourself when you want the answer before pushing. Never skip the hooks with `--no-verify`.
   The one exception: throwaway prototype/* branches, which are never merged, may skip them when pnpm check can't run (for example in a cloud sandbox without Docker).
5. **Use the glossary's words.** Name things with the terms in [GLOSSARY.md](GLOSSARY.md) and avoid the words it lists under _Avoid_.
6. **No dead or commented-out code.** Delete it; git keeps the history. Unused files, exports and dependencies fail the unused-code check (Knip).
7. **Follow the strict settings.** TypeScript runs with `strict` and `noUncheckedIndexedAccess`; ESLint uses typescript-eslint's strict type-aware rules with zero warnings allowed. Fix the cause instead of disabling a rule; a rare, justified exception carries a comment saying why.
8. **A feature ships with its guide page.** A change a user, administrator or plugin developer can see comes with its page in the User, Server or Developer guide (`docs/guide/`), written or updated in the same change. Server instructions live on their own Server guide page (`docs/guide/server/`, listed in its [README](docs/guide/server/README.md)), never in the repo's README.md; a new setting also goes in `.env.example` and on the [Settings](docs/guide/server/settings.md) page, a new command also on the [Command](docs/guide/server/command.md) page. An allowed break or a deprecated part gets its line on the Developer guide's [New PaperStack versions](docs/guide/developer/new-paperstack-versions.md) page (`pnpm breaking-changes` checks it).

## Tools

All shared tool config lives in `packages/config` (tsconfig, ESLint, Prettier, Vitest, jscpd, Knip); each app and package extends it instead of writing its own. Prettier formats everything and sorts Tailwind classes. Lefthook, installed by `pnpm install`, formats and lints staged files on commit.

On Linux, `pnpm check` runs straight on your computer. On macOS it runs the same checks inside a Linux container instead ([ADR 0157](docs/adr/0157-on-macos-pnpm-check-runs-its-checks-in-a-linux-container.md)), so it works there too: it needs only Node 24, pnpm and Docker Desktop running, and the container brings its own Poppler, Tesseract and vips. It checks a clean copy of your working tree (your changes and new files, never ignored ones such as `node_modules`), one task per 4 GiB of Docker's memory (at most one per 2 of its CPUs) with at most 2 Vitest workers each, so it fits Docker Desktop's memory; give Docker more memory in Docker Desktop's settings and it runs more at once ([ADR 0160](docs/adr/0160-tests-reuse-loaded-modules-and-the-check-container-runs-tasks-by-dockers-memory.md)); it is slower than a Linux run, and later runs reuse its install and cache. `pnpm check --in-container` takes the container path on Linux too.

On Linux, `pnpm check` needs on your computer: Node 24 (24.7 or later), Docker (the tests start their own Postgres and Valkey), Poppler's `pdftoppm` and `pdftotext` for the PDF thumbnail and file text tests (`apt install poppler-utils` or `apk add poppler-utils`), and `tesseract` with its English, German and French data and libvips' `vipsthumbnail` for the OCR plugin's tests (`apt install tesseract-ocr tesseract-ocr-eng tesseract-ocr-deu tesseract-ocr-fra libvips-tools` or `apk add tesseract-ocr tesseract-ocr-data-eng tesseract-ocr-data-deu tesseract-ocr-data-fra vips-tools`); without them those tests fail, saying what to install.
