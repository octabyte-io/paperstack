# Nothing is removed at 1.0, and a real break is excused only when the major goes up

1.0.0 removes nothing. It freezes what is already there. The leftovers kept "until v1.0" leave before the first public release (v0.12.0), because nobody outside has ever used them: the `paperstack-admin` alias goes (its Dockerfile stand-in, smoke test and upgrade-steps line too), and `/ui/build` moves out of the Plugin SDK into `paperstack build`'s package, where the private sandbox frame also imports it. Event versions marked "no longer sent" stay listed for good, because stored events still have those shapes. Before 1.0 there is one "last look" over every public SDK export, `/api/v1` endpoint, manifest field and event. Each one is kept, or renamed or removed in the last 0.x release with its usual allowed-breaks line, so 1.0.0's release notes read "Changes that may break plugins or scripts: None."

The release check needs no 1.0 switch. A line in `allowed-breaks.txt` may excuse a real break while the major is still 0, or when this release's major is higher than the major of the tag it compares against. In every other case it may only excuse a false alarm or the security exception. So a 1.0.0 release candidate compared with 0.x may still list breaks, 1.0.0 compared with that release candidate may not, and 2.0.0 uses the same rule. A check whose file is missing from the old tag (for example an SDK report added after v0.12.0) skips with a notice and makes this release its baseline, as it already does when there is no tag at all.

Docs and check messages describe both rules now ("Before 1.0: … From 1.0: …"). The commit that raises the version to 1.0.0 follows a short checklist: delete the before-1.0 sentences, commit the frozen built `hello` folder, and check that the examples declare `^1.0.0`.

## Considered Options

- **Remove the leftovers in 1.0.0, as first planned (ADR 0097)**: this would keep a compatibility shim for users who never existed, and give 1.0.0 breaks to list.
- **Collect planned clean-ups into 1.0.0 itself**: a break that ships in a 0.x release gets a release's worth of feedback before it is frozen for all of 1.x.
- **A one-off "allow breaks" flag for the 1.0.0 release**: someone has to remember to set it and clear it. The major-number rule works the same way again at 2.0.
