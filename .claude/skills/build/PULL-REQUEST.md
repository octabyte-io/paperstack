# Landing work through a pull request

Every change reaches `main` through a pull request, so GitHub runs the checks (`.github/workflows/checks.yml`, the parts of `pnpm check` side by side, about 10 minutes) before it lands. Nobody reviews it by hand: once the checks pass, you merge it yourself. `/build`, `/fix` and `/planning` all land their work this way.

1. **Branch.** From the latest `main` (`git pull --rebase origin main`), make a branch named for the work: `build/<spec-number>-<short-name>`, `fix/<issue-number>-<short-name>` or `plan/<spec-number>-<short-name>` (for example `fix/57-search-empty-tag`). Put the commits on it, never on `main`.
2. **Push.** `git push -u origin <branch>`. The pre-push hook runs nothing heavy; GitHub runs the checks. Never `--no-verify`.
3. **Open the pull request** against `main` with `gh pr create --base main --head <branch>`. Its title says what the change does as a fact. Its body says what changed and why in a few lines, lists each issue it works on as `Refs #<n>` (never `Closes`: the issues close with their evidence after the merge) and names any check you could not run here, such as `pnpm smoke`, and why.
4. **Wait for the checks**: `gh pr checks <number> --watch --fail-fast`, in the background. Do not poll by hand.
5. **A red check.** Read its log (`gh run view <run-id> --log-failed`). If a test timed out or a runner failed with nothing pointing at the change, re-run only the failed jobs once (`gh run rerun <run-id> --failed`). Otherwise it is real: fix it on the same branch, push, and wait again. Never skip, disable or loosen a test to get green.
6. **Merge** once every check is green: `gh pr merge <number> --rebase --delete-branch`. Rebase keeps each commit as it was, so the issue comments can name them; never a merge commit, never a squash that hides them. If `main` moved and the pull request can't merge, `git pull --rebase origin main` on the branch, push with `--force-with-lease` (your own branch only, never `main`), and wait for the checks again.
7. **Update local `main`**: `git checkout main && git pull --rebase origin main`. The commits on `main` now have new hashes; name those in the issue comments.

Never push to `main` directly and never force-push `main`.
