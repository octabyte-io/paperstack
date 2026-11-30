// `pnpm upgrade-check`: the release check that a real install of the previous published release upgrades
// to the images of this one and keeps everything. Run by the release workflow after the smoke test, the
// scaffold check and the GHCR login (`--no-build`, on the images it built), and runnable on a laptop with
// Docker and a signed-in `gh`, where it builds today's images first. `--from <version>` starts from any older release.
//
// It starts from the highest published (not draft) GitHub Release lower than this one, by the image tags'
// version logic (scripts/upgrade-check-plan.ts); with none it says "No earlier release: upgrade check
// skipped" and passes. It downloads that release's attached compose.yaml, pulls its two PaperStack images
// (failing when it can't), builds Auto-tag from that release's git tag into the plugins folder, starts the
// install with one `.env` written once and kept, fills it (scripts/upgrade-check-fill.ts) and takes a
// snapshot through the api (scripts/upgrade-check-snapshot.ts); then it switches to today's compose.yaml
// under the same Compose project name, so the volumes carry over, waits until it is healthy and takes the
// snapshot again: the two must match exactly. Then come the checks after the switch
// (scripts/upgrade-check-after.ts): the upgrade's log lines, roles, access, tokens, the AI secret, search,
// a new upload, and the saved file texts and thumbnails not made again. On failure it prints the last api and
// worker log lines first. The project, its volumes and its folder are removed every time, pass or fail, and
// it stops itself after 10 minutes. It takes about 4 minutes.
//
// The web helpers it shares with `pnpm smoke` read WEB_PORT when they load, so it is set first (3995, beside
// the smoke stack's ports) and the check is loaded after.
process.env['WEB_PORT'] ??= '3995';
await import('./upgrade-check-run.ts');
