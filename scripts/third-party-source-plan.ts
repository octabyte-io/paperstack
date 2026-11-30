// What the release's third-party source archive must hold (ADR 0155): from each image's
// THIRD-PARTY-NOTICES.txt, every copyleft component (an entry with a `Source code:` line), and where
// its exact upstream source comes from. An Alpine package's source is the aport it was built from (its
// origin at the aports commit its installed package database records); sharp's prebuilt libvips
// (`@img/sharp-libvips-<platform>`) comes from the sharp-libvips release of its version; any other npm
// package (a copy compiled into another package included) comes from its own npm release. A copyleft
// component with none of these (an Alpine package at another version than installed, a compiled copy
// that states no version) has no known source, and the archive must not be made without it.

/** What the plan reads from one image. */
export interface ImageContents {
  /** The image's name, for messages. */
  readonly image: string;
  /** The image's THIRD-PARTY-NOTICES.txt. */
  readonly notices: string;
  /** The image's Alpine package database, `/lib/apk/db/installed`. */
  readonly installedPackages: string;
}

/** One aport whose source goes in the archive: the Alpine packages it built. */
export interface AlpineSource {
  readonly origin: string;
  /** `<pkgver>-r<pkgrel>`. */
  readonly version: string;
  /** The aports commit the packages were built from. */
  readonly commit: string;
  /** `<name> <version>` of each package, as the notices list it. */
  readonly packages: readonly string[];
}

/** One sharp-libvips release whose source goes in the archive: the platform packages it built. */
export interface SharpLibvipsSource {
  readonly version: string;
  readonly packages: readonly string[];
}

/** One npm package release whose published tarball goes in the archive. */
export interface NpmSource {
  readonly name: string;
  readonly version: string;
}

export interface SourcePlan {
  readonly alpine: readonly AlpineSource[];
  readonly sharpLibvips: readonly SharpLibvipsSource[];
  readonly npm: readonly NpmSource[];
  /** `<name> <version> (<image>)` of each copyleft component with no known source. */
  readonly unknown: readonly string[];
  /** Each source archive address the notices point to. */
  readonly addresses: readonly string[];
}

interface CopyleftComponent {
  readonly name: string;
  readonly version: string;
  readonly address: string;
}

/** The entries of `notices` that point to a source archive. */
function copyleftComponents(notices: string): CopyleftComponent[] {
  return notices.split(`\n\n${'='.repeat(80)}\n\n`).flatMap((entry) => {
    const [heading = ''] = entry.split('\n', 1);
    const address = /^Source code: (.+)$/m.exec(entry.split('\n\n', 1)[0] ?? '')?.[1];
    // A copy compiled into another package may state no version: its heading is only its name.
    const space = heading.lastIndexOf(' ');
    if (address === undefined) return [];
    return space < 0
      ? [{ name: heading, version: '', address }]
      : [{ name: heading.slice(0, space), version: heading.slice(space + 1), address }];
  });
}

interface InstalledPackage {
  readonly version: string;
  readonly origin: string;
  readonly commit: string;
}

/** Each package in an Alpine package database, by name. */
function installedPackages(database: string): Map<string, InstalledPackage> {
  const packages = new Map<string, InstalledPackage>();
  for (const block of database.split(/\n\n+/)) {
    const field = (key: string) => new RegExp(`^${key}:(.*)$`, 'm').exec(block)?.[1] ?? '';
    if (field('P') !== '')
      packages.set(field('P'), { version: field('V'), origin: field('o'), commit: field('c') });
  }
  return packages;
}

const sharpLibvips = /^@img\/sharp-libvips-/;
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function thirdPartySourcePlan(images: readonly ImageContents[]): SourcePlan {
  const alpine = new Map<string, Omit<AlpineSource, 'packages'> & { packages: Set<string> }>();
  const libvips = new Map<string, Set<string>>();
  const npm = new Map<string, NpmSource>();
  const unknown = new Set<string>();
  const addresses = new Set<string>();
  for (const { image, notices, installedPackages: database } of images) {
    const installed = installedPackages(database);
    for (const { name, version, address } of copyleftComponents(notices)) {
      addresses.add(address);
      const component = `${name} ${version}`.trim();
      const os = installed.get(name);
      if (os?.version === version) {
        const key = `${os.origin} ${os.version} ${os.commit}`;
        const source = alpine.get(key) ?? { ...os, packages: new Set<string>() };
        source.packages.add(component);
        alpine.set(key, source);
      } else if (sharpLibvips.test(name)) {
        libvips.set(version, (libvips.get(version) ?? new Set<string>()).add(component));
      } else if (os === undefined && version !== '') {
        npm.set(component, { name, version });
      } else unknown.add(`${component} (${image})`);
    }
  }
  return {
    alpine: [...alpine.values()]
      .map(({ origin, version, commit, packages }) => ({
        origin,
        version,
        commit,
        packages: [...packages].sort(byText),
      }))
      .sort((a, b) => byText(`${a.origin} ${a.version}`, `${b.origin} ${b.version}`)),
    sharpLibvips: [...libvips.entries()]
      .map(([version, packages]) => ({ version, packages: [...packages].sort(byText) }))
      .sort((a, b) => byText(a.version, b.version)),
    npm: [...npm.entries()].sort(([a], [b]) => byText(a, b)).map(([, source]) => source),
    unknown: [...unknown].sort(byText),
    addresses: [...addresses],
  };
}
