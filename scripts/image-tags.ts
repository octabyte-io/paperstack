// Which tags a release moves: always `x.y.z`; `x.y` only when this is the highest version in its `x.y` line,
// and `latest` only when it is the highest version overall, so a late patch on an old line moves neither the
// newer line nor `latest`. Images get every one of these tags. Each public package on npm gets one dist-tag, the
// widest of them: `latest`, else `release-x.y`, else `release-x.y.z` (npm refuses a tag like `0.7` because it
// reads as a version). A prerelease (`x.y.z-rc.N`) moves only its exact image tag and puts its packages under
// the npm dist-tag `next`, never `latest`; prerelease git tags never count as higher versions. The release workflow runs `node scripts/image-tags.ts <image> <version>` and gets the
// image tags comma-separated (it reads the git tags); scripts/publish-packages.ts uses `npmDistTag`.
import { execFileSync } from 'node:child_process';

import { compareVersions, isPrerelease, parseVersion, versionTags } from './version.ts';

/** The tags a release moves, narrowest first: `x.y.z`, then maybe `x.y`, then maybe `latest`. */
function releaseTags(version: string, gitTags: readonly string[]): string[] {
  const released = parseVersion(version);
  if (isPrerelease(released)) return [released.text];
  const higher = versionTags(gitTags).filter((other) => compareVersions(other, released) > 0);
  const tags = [released.text];
  if (!higher.some((other) => other.major === released.major && other.minor === released.minor)) {
    tags.push(`${String(released.major)}.${String(released.minor)}`);
  }
  if (higher.length === 0) tags.push('latest');
  return tags;
}

export function imageTags(image: string, version: string, gitTags: readonly string[]): string[] {
  return releaseTags(version, gitTags).map((tag) => `${image}:${tag}`);
}

export function npmDistTag(version: string, gitTags: readonly string[]): string {
  if (isPrerelease(parseVersion(version))) return 'next';
  const widest = releaseTags(version, gitTags).at(-1);
  return widest === 'latest' ? widest : `release-${String(widest)}`;
}

export function gitVersionTags(): string[] {
  return execFileSync('git', ['tag', '--list', 'v*'], { encoding: 'utf8' }).split('\n');
}

if (import.meta.main) {
  const [image, version] = process.argv.slice(2);
  if (image === undefined || version === undefined) {
    console.error('Usage: node scripts/image-tags.ts <image> <version>');
    process.exit(2);
  }
  console.log(imageTags(image, version, gitVersionTags()).join(','));
}
