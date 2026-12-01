# The release workflow runs its checks as jobs side by side, and builds arm64 on arm

The release workflow ran every step one after another on one 4-CPU runner. `pnpm check` alone took 38 minutes there, 30 of them the api tests (435 files, about an hour of test time on 2 Vitest workers), and the arm64 images were built under QEMU after it, many times slower than on arm. Now the workflow is a set of jobs, each on a runner of its own: `pnpm check` cut into parts (`pnpm check --part <part> [--shard <i>/<n>]`: the checks that aren't tests, the tests of every package but the four slowest, and the api, web, AI and OCR tests each split into Vitest shards), the breaking-changes, production build and SDK test utilities checks, the amd64 images with the license gate and the third-party source archive, the smoke check on four machines, each on a fresh stack of its own (`pnpm smoke --part core`, and the Playwright browser tests in three shares of whole files, each starting at a file that needs nothing from an earlier one, `pnpm smoke --part browser --share <n>`, the last also running the email pass), the scaffold and upgrade checks, and the arm64 images on an `ubuntu-24.04-arm` runner. The push job needs every one of them, and the publish job (release files, then npm) needs the push job, so nothing is pushed or published unless everything passed, as before.

The amd64 images are built once, each on a runner of its own (its cache export alone takes minutes), and their layers kept in the GitHub Actions cache; the license gate, smoke, scaffold, upgrade and push jobs build them again from it, which only exports and loads them. The push job builds both platforms from the amd64 and arm64 caches, so it builds nothing again; QEMU stays only as the fallback for a layer the cache lacks.

## Considered Options

- **One runner, more Vitest workers**: the 4 CPUs are the limit; with a worker per CPU, timed steps and hooks ran out of time.
- **Larger runners**: they cost money, while the repo is public and GitHub's standard and arm64 runners cost nothing, however many run at once.
- **Build the images once and hand them to later jobs as files**: both images uploaded once and downloaded by three jobs, where the cache already holds every layer and the push job needs it anyway.

## Consequences

- A release takes about as long as its slowest job, not the sum of all of them.
- Every check still runs: a test checks that the workflow runs every part of `pnpm check`, each slow part in all its shards, and that the parts together are the whole check. A new check task goes in `checkTasks` and so in a part.
- A failed job can be re-run alone (Re-run failed jobs), which a flaky shard no longer turns into a full run.
- The tests that read the workflow check order through jobs: a step runs before another when it comes earlier in the same job, or in a job the other's job needs.
