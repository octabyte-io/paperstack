# From 1.0 a plugin's `paperstack` range is a lower bound within one major, and a prerelease fits as the release it previews

From 1.0 on, nothing a plugin relies on breaks inside a major. So a plugin made with PaperStack 1.4 says it fits "1.4 or any later 1.x". The scaffold writes `^<major>.<minor>.0` (`^1.4.0`) for both the manifest's `paperstack` range and the plugin SDK peer range, so the two never disagree. Before 1.0 the scaffold kept to one minor (`>=0.10.0 <0.11.0`), because any minor could break things. The example plugins in the repo ("Hello", "Auto-tag by file type", "File PDFs into a folder", "Word count") move to the same `^1.0.0` form at 1.0, so they show what a new author is told to write. Official plugins keep their exact-version range (ADR 0118).

A 0.x plugin on a 1.x install is refused like any plugin that doesn't fit. There is no grace rule, because the range is the author's own promise and quietly overriding it would weaken the promise 1.0 makes. The refusal names the case, for example: "Word Count was made for PaperStack 0.x and needs >=0.12.0 <0.13.0; this is 1.0.0. Ask its author for a 1.x version."

A prerelease is checked as the release it previews: `1.1.0-beta.1` fits as `1.1.0`, and `1.0.0-rc.1` as `1.0.0`. This replaces checking with prereleases counted, where `1.0.0-rc.1` sorts below `1.0.0`. Under that rule, every `<1.0.0` plugin loaded on the 1.0 release candidate and was then refused on the real 1.0. Now what testers see on a prerelease matches what everyone sees on the release, and a `^1.1.0` plugin can be tried on the 1.1 beta.

A hand-written range with no upper end, such as `>=1.0.0`, is still accepted, but the manifest check warns that it will also load on 2.0, where breaks are allowed. The scaffold never writes one.

## Considered Options

- **Keep the one-minor scaffold range after 1.0**: every plugin would need a new release for every PaperStack minor, even though nothing it uses can break.
- **Let 0.12 plugins run on 1.0 (a grace rule)**: it is easy for admins on upgrade day, but it ignores what the author promised, and it is a special case that would need to be explained forever.
- **npm's default prerelease rule (prereleases fit only ranges that name them)**: it would refuse almost every plugin on a beta, so nobody could test plugins before a release.
