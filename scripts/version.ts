// Versions are `x.y.z` releases or `x.y.z-rc.N` release candidates (prereleases); an optional leading `v` is
// accepted. A prerelease sorts below its own release (`1.0.0-rc.2` < `1.0.0`). Release tags, the "last
// release" to compare with and the image and npm `latest` tags only ever count releases: a prerelease is
// published for trying out (images at its exact tag, npm packages under the `next` dist-tag) and promises
// nothing.
export interface Version {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  /** N of `-rc.N`; undefined for a release. */
  readonly rc: number | undefined;
  /** `x.y.z` or `x.y.z-rc.N`, without the `v`. */
  readonly text: string;
}

const number = String.raw`(0|[1-9]\d*)`;
const versionPattern = new RegExp(
  String.raw`^v?${number}\.${number}\.${number}(?:-rc\.${number})?$`,
);

export function parseVersion(input: string): Version {
  const match = versionPattern.exec(input.trim());
  if (match === null) {
    throw new Error(`"${input}" is not a release version like 1.2.3 or 1.2.3-rc.1`);
  }
  const [major, minor, patch] = match.slice(1, 4).map(Number) as [number, number, number];
  const rc = match[4] === undefined ? undefined : Number(match[4]);
  const release = `${String(major)}.${String(minor)}.${String(patch)}`;
  return {
    major,
    minor,
    patch,
    rc,
    text: rc === undefined ? release : `${release}-rc.${String(rc)}`,
  };
}

/** Whether `version` is a prerelease (`x.y.z-rc.N`). */
export const isPrerelease = (version: Version): boolean => version.rc !== undefined;

/** Negative when `a` is lower than `b`, 0 when equal, positive when higher. */
export function compareVersions(a: Version, b: Version): number {
  const rcOrder = (version: Version) => version.rc ?? Number.MAX_SAFE_INTEGER;
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch || rcOrder(a) - rcOrder(b);
}

/** The release versions among git tags like `v1.2.3`; prereleases and other tags are skipped. */
export function versionTags(gitTags: readonly string[]): Version[] {
  return gitTags.flatMap((tag) => (/^v\d/.test(tag) ? tryParse(tag) : []));
}

function tryParse(tag: string): Version[] {
  try {
    const version = parseVersion(tag);
    return isPrerelease(version) ? [] : [version];
  } catch {
    return [];
  }
}
