# Every change reaches `main` through a pull request, gated by the GitHub checks

The maintainer's work used to go straight to `main`, and the pre-push hook's `pnpm check` was its only gate. On one computer that run takes about 25 minutes for every push, and a busy machine times out tests that pass alone, so a push could fail for no fault of the change. GitHub runs the same checks on a pull request as parts side by side in about 10 minutes (ADR 0161). Now every change, the maintainer's included, goes through a pull request from a branch of this repo: `/build` opens one per spec, `/fix` one per bug and `/planning` one for its glossary and ADR changes. Once every check is green, the one who opened it merges it (rebase, so each commit keeps its message) without waiting for a human review. The pre-push hook no longer runs `pnpm check`; the pre-commit hook still formats and lints staged files, and `pnpm check` still works on any computer. `.claude/skills/build/PULL-REQUEST.md` holds the steps.

## Considered Options

- **Keep pushing to `main`, with a lighter pre-push hook, and run the checks on GitHub after each push**: a broken commit would sit on `main` for 10 minutes before anyone knew.
- **Keep the full `pnpm check` in the pre-push hook as well**: every push to a pull request's branch would wait 25 minutes for checks GitHub runs anyway.
- **Squash each pull request into one commit**: a spec's tickets would share one commit, and each ticket's comment could no longer name its own.

## Consequences

- `main` only moves through merged pull requests, each with green checks; the release commit and tag that `scripts/release.ts` pushes are the one exception, and the release workflow runs the checks on them.
- A spec's tickets land on one build branch and reach `main` together, in one pull request.
- This amends "Pull requests run the checks on GitHub" (ADR 0161), whose push-to-`main` gate it replaces.
