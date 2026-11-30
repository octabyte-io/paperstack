// Whether a plugin fits the running PaperStack (ADR 0126): its manifest's `paperstack` range is
// checked against the release the running version is or previews, so `1.1.0-beta.1` counts as
// `1.1.0`. A range that is exactly the running version fits too, as the official plugins built into
// the image name the version they ship in, a prerelease such as `1.0.0-rc.1` included. A plugin that
// doesn't fit is refused: never loaded, never installable.
import semver from 'semver';

export type PaperStackFit =
  | { readonly fits: true }
  /** "needs ^1.2.0, this is 0.9.0". */
  | {
      readonly fits: false;
      readonly needs: string;
      readonly running: string;
      /** Running PaperStack is 1.x or later and the range fits only 0.x. */
      readonly madeForZero: boolean;
    };

/** The release `version` is or previews: `1.1.0` for `1.1.0-beta.1`. */
const releaseOf = (version: string): string => {
  const { major, minor, patch } = new semver.SemVer(version);
  return `${String(major)}.${String(minor)}.${String(patch)}`;
};

/** Whether `range` fits no version from 1.0.0 on. */
const onlyZero = (range: string): boolean => semver.gtr('1.0.0', range);

/** Whether a plugin needing PaperStack `range` (a checked manifest's) fits PaperStack `running`. */
export function paperstackFit(range: string, running: string): PaperStackFit {
  const release = releaseOf(running);
  const exactly = semver.valid(range) !== null && semver.eq(range, running);
  return exactly || semver.satisfies(release, range, { includePrerelease: true })
    ? { fits: true }
    : {
        fits: false,
        needs: range,
        running,
        madeForZero: semver.major(release) >= 1 && onlyZero(range),
      };
}

/** Whether one of a range's `||` parts has no upper end: no `<`, `<=` or exact version in it. */
const unbounded = (part: readonly semver.Comparator[]): boolean =>
  part.every(({ operator, value }) => value === '' || operator.startsWith('>'));

/**
 * The warning about a `paperstack` range with no upper end (`>=1.0.0`), which would also load the
 * plugin on the next major, where breaks are allowed; nothing for a range within one major.
 */
export function openRangeWarnings(range: string): string[] {
  let parts: (readonly semver.Comparator[])[];
  try {
    parts = new semver.Range(range).set.filter(unbounded);
  } catch {
    return [];
  }
  const lowest = parts
    .map((part) => semver.minVersion(new semver.Range(part.map(String).join(' '))))
    .filter((version) => version !== null)
    .sort(semver.compare)
    .at(0);
  if (lowest === undefined) return [];
  const next = lowest.major === 0 ? '1.0' : `${String(lowest.major + 1)}.0`;
  const instead = semver.eq(lowest, '0.0.0') ? '' : `: write ^${releaseOf(lowest.version)} instead`;
  return [
    `"paperstack" is ${range}, which has no upper end, so the plugin would also load on PaperStack ${next}, where breaks are allowed${instead}`,
  ];
}

/**
 * Whether a needed plugin's `version` meets a `requires` range, read with prereleases counted
 * (ADR 0069): unlike PaperStack's own, a plugin's prerelease sorts before its release.
 */
export const versionMeets = (range: string, version: string): boolean =>
  semver.satisfies(version, range, { includePrerelease: true });

/** A plugin that doesn't fit the running PaperStack: the `fits: false` side of `PaperStackFit`. */
export type PaperStackMisfit = Extract<PaperStackFit, { readonly fits: false }>;

/**
 * Why a plugin is refused for `misfit`, after its name and without the last full stop: "needs
 * PaperStack ^1.2.0, this is 0.9.0", then ", so `so`" if given. A 0.x plugin on a 1.x PaperStack
 * is named as such, with what to do, and gets no `so`: "was made for PaperStack 0.x and needs
 * ^0.12.0; this is 1.0.0. Ask its author for a 1.x version".
 */
export function misfitWhy(misfit: PaperStackMisfit, so?: string): string {
  const { needs, running } = misfit;
  return misfit.madeForZero
    ? `was made for PaperStack 0.x and needs ${needs}; this is ${running}. Ask its author for a 1.x version`
    : `needs PaperStack ${needs}, this is ${running}${so === undefined ? '' : `, so ${so}`}`;
}

/**
 * The line every refusal of a plugin `displayName` that doesn't fit reads (see `misfitWhy`):
 * "Word Count needs PaperStack ^1.2.0, this is 0.9.0, so it can’t be installed.".
 */
export const misfitLine = (displayName: string, misfit: PaperStackMisfit, so?: string): string =>
  `${displayName} ${misfitWhy(misfit, so)}.`;
