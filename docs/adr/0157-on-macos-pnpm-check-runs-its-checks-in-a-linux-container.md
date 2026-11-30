# On macOS, pnpm check runs its checks in a Linux container

`pnpm check`, and so the pre-push hook, could never pass on a Mac. Plugins and file jobs run under `ulimit -d`, which macOS refuses. Deleting a folder fails with another error than on Linux. Homebrew's Tesseract reads images differently from the Linux packages. On Linux the same commit passed every check. So on macOS `pnpm check` now runs every check inside a Linux container (Ubuntu 24.04, from `scripts/check.Dockerfile`), the way the v0.12.0 tests were run to publish that release. On Linux it still runs straight on the computer, as before. `pnpm check --in-container` takes the container path anywhere.

The container checks a clean copy of the working tree (tracked and new files, never ignored ones such as `node_modules`, whose native packages are macOS builds) and installs from the lockfile. The tests start their Postgres, Valkey and the rest on the computer's own Docker, through its socket. Inside the container turbo runs one task at a time (`--concurrency=1`) and Vitest at most 2 workers (`VITEST_MAX_WORKERS=2`): with Docker Desktop's default 8 GB, turbo's 10 tasks at once and a Vitest worker per CPU ran out of memory. The pnpm store and turbo's cache stay in Docker volumes, so a second run checks only what changed.

## Considered Options

- **Skip the Linux-only tests on macOS, with a note**: the pre-push hook would pass on a Mac without having run the plugin, file job and OCR tests, which are the ones most likely to break. CI runs only at release, so the hook is the only gate.
- **Say macOS isn't a place to run it**: Mac contributors could then only push with `--no-verify`, which the coding standards forbid.

## Consequences

- On a Mac, `pnpm check` needs only Node, pnpm and Docker Desktop running. Poppler, Tesseract and vips come with the container, not Homebrew. It is slower than a Linux run: one task at a time, and a fresh install in the container each time.
- Every check task must pass from a fresh clone, as the container starts from one. The root tests now wait for the example plugins they copy to be built, and the Plugin SDK's lint and typecheck wait for its own build.
