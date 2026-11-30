// `pnpm license-gate <image>...`: the release's license gate (ADR 0155). Scans each image, already in the
// local Docker, with Trivy from its official Docker image at a pinned version (licenses only: no
// vulnerability database is downloaded), and fails when any package in it carries a license that is not on
// the allowlist next to this script, naming the image, the package, where it sits and the license. Trivy
// splits a license expression into its ids, so the allowlist holds single SPDX ids; the few names that
// are no SPDX id (such as Alpine's `custom`) are allowed only for the packages named beside them. Runs
// only in the release workflow, after the amd64 images are built and before anything is pushed or
// published, so a failed gate leaves nothing half-released.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const trivyImage =
  'aquasec/trivy:0.76.1@sha256:790fd66d1697395d8693d1acaa1ea702406a20f109b6fc7bac8db623eca6c06c';

/** What a Trivy license report (`--scanners license --format json`) holds that the gate reads. */
export interface LicenseReport {
  readonly Results?: readonly {
    readonly Target: string;
    readonly Licenses?: readonly { PkgName: string; FilePath: string; Name: string }[];
  }[];
}

/** Whether package `pkg` may carry license `license`. */
export type LicenseAllowlist = (license: string, pkg: string) => boolean;

/**
 * The allowlist that `text` (the allowlist file's format) holds: one license per line, `#` starting a
 * comment; a line `<license>, only for <package>[, <package>]...` allows that license for those packages
 * alone (for the names Alpine and npm packages give that are not SPDX ids, such as `custom`).
 */
export function parseLicenseAllowlist(text: string): LicenseAllowlist {
  const anywhere = new Set<string>();
  const only = new Map<string, Set<string>>();
  for (const line of text.split('\n')) {
    const entry = line.replace(/#.*/, '').trim();
    if (entry === '') continue;
    const [license = '', packages] = entry.split(', only for ');
    if (packages === undefined) anywhere.add(license);
    else only.set(license, new Set(packages.split(',').map((pkg) => pkg.trim())));
  }
  return (license, pkg) => anywhere.has(license) || only.get(license)?.has(pkg) === true;
}

/** The committed allowlist, `license-allowlist.txt` next to this script. */
export const readLicenseAllowlist = (): LicenseAllowlist =>
  parseLicenseAllowlist(readFileSync(new URL('license-allowlist.txt', import.meta.url), 'utf8'));

/** Each license in `report` that `allows` refuses, as `<package> (<where>): <license>`. */
export function unlistedLicenses(report: LicenseReport, allows: LicenseAllowlist): string[] {
  return (report.Results ?? []).flatMap(({ Target, Licenses = [] }) =>
    Licenses.filter(({ Name, PkgName }) => !allows(Name, PkgName)).map(
      ({ PkgName, FilePath, Name }) =>
        `${PkgName} (${FilePath === '' ? Target : FilePath}): ${Name}`,
    ),
  );
}

/** Trivy's license report of the local image `image`, or an error message. */
function scan(image: string): LicenseReport | string {
  const result = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--volume',
      '/var/run/docker.sock:/var/run/docker.sock',
      trivyImage,
      'image',
      '--image-src',
      'docker',
      '--scanners',
      'license',
      '--format',
      'json',
      '--quiet',
      image,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 256 * 1024 * 1024 },
  );
  if (result.error !== undefined) return `could not run Docker (${result.error.message})`;
  if (result.status !== 0) return `Trivy failed (exit code ${String(result.status)})`;
  return JSON.parse(result.stdout) as LicenseReport;
}

function main(images: string[]): number {
  if (images.length === 0) {
    console.error('Usage: pnpm license-gate <image>...');
    return 2;
  }
  const allows = readLicenseAllowlist();
  let passed = true;
  for (const image of images) {
    const report = scan(image);
    const problems = typeof report === 'string' ? [report] : unlistedLicenses(report, allows);
    for (const problem of problems) console.error(`pnpm license-gate: ${image}: ${problem}`);
    if (problems.length === 0) console.log(`pnpm license-gate: ${image}: every license is allowed`);
    passed &&= problems.length === 0;
  }
  if (!passed)
    console.error(
      'pnpm license-gate: a license above is not on scripts/license-allowlist.txt. Drop the package, or add the license to the list if PaperStack may ship it.',
    );
  return passed ? 0 : 1;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
