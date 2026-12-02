# Pull requests run the checks on GitHub

GitHub ran the checks only at release, to stay within a small Actions budget. The repo is public, so GitHub-hosted runners cost nothing, and since ADR 0159 the checks run as parts side by side in about 10 minutes. Now `.github/workflows/checks.yml` runs them on every pull request and by hand, and the release workflow calls the same workflow for its checks, so the two never drift apart. A push to `main` runs nothing on GitHub: the maintainer's work goes straight to `main`, and the pre-push hook's `pnpm check` stays its gate. `pnpm check` keeps working on any computer, unchanged.

## Considered Options

- **Also on every push to `main`**: the pre-push hook already ran the same checks on that commit; a second run would only report what is known.
- **A copy of the check jobs in each workflow**: the two lists would drift, and a part could run at release but not on pull requests.

## Consequences

- An outside contributor's pull request shows whether the checks pass before anyone reviews it.
- A newer push to a pull request stops the checks still running for the older one.
- A test checks that the release calls `checks.yml` and that the push job needs it.

## Amendment: every change goes through a pull request

The maintainer's work no longer goes straight to `main`: it goes through a pull request too, and the pre-push hook no longer runs `pnpm check`. These checks are now the gate for every change, as "Every change reaches `main` through a pull request, gated by the GitHub checks" (ADR 0163) records.
