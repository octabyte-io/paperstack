// The notices generator (ADR 0155): given a description of what ships, the text of one
// THIRD-PARTY-NOTICES.txt listing each outside component with its license and notice texts, and where
// the source of each copyleft one is. It is built from what ships, never committed, and is the same
// for the same input (sorted, no build time). PaperStack's own packages are left out: their LICENSE
// files cover them.
import { type Component } from './component.ts';
import { isCopyleft } from './copyleft.ts';
import { bundledPackages, installedPackages, type Metafile } from './npm-packages.ts';
import { extraComponents, osPackages, type OsPackages } from './other-components.ts';
import { exceptionTexts, standardTexts } from './standard-texts.ts';

export interface Shipped {
  /** `node_modules` folders that ship, such as `pnpm deploy` output. */
  readonly nodeModules: readonly string[];
  /** Metafiles of esbuild bundles that inline outside code. */
  readonly metafiles: readonly Metafile[];
  /** The installed Alpine packages, when the image has any to list. */
  readonly osPackages?: OsPackages;
  /** Description files of extra components, such as fonts. */
  readonly extras: readonly string[];
  /** The address of this version's source archive, where the copyleft components' source is. */
  readonly sourceArchive: string;
}

/** Thrown, naming each component, when some shipped component has no license the generator can find. */
export class MissingLicenses extends Error {}

const ownPackage = /^@(paperstack|octabyte-io)\//;
const rule = '='.repeat(80);

const copyrightLine = (texts: readonly string[]) =>
  texts
    .flatMap((text) => text.split('\n'))
    .map((line) => line.trim())
    .find((line) => /^(copyright\b|©|\(c\) *\d)/i.test(line));

/** A component's entry: its heading lines, then each license text, then each NOTICE text. */
function entry(
  component: Component,
  licenseTexts: readonly string[],
  sourceArchive: string,
): string {
  // The copyright line comes from the files the component ships, never from a standard text.
  const copyright = copyrightLine(component.licenseTexts);
  const head = [
    `${component.name} ${component.version}`.trim(),
    ...(component.compiledInto === undefined ? [] : [`Compiled into ${component.compiledInto}`]),
    `License: ${component.license}`,
    ...(copyright === undefined ? [] : [copyright]),
    ...(isCopyleft(component.license) ? [`Source code: ${sourceArchive}`] : []),
  ];
  return [
    head.join('\n'),
    ...licenseTexts.map((text) => text.trimEnd()),
    ...component.noticeTexts.map((text) => `NOTICE:\n\n${text.trimEnd()}`),
  ].join('\n\n');
}

/** Each component once (by name and version), in name then version order. */
function sorted(components: readonly Component[]): Component[] {
  const byKey = new Map<string, Component>();
  for (const component of components) {
    const key = `${component.name}\0${component.version}\0${component.compiledInto ?? ''}`;
    if (!byKey.has(key)) byKey.set(key, component);
  }
  return [...byKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, component]) => component);
}

const usable = (license: string) => license !== '' && license !== 'UNLICENSED';

/**
 * The LGPL-3.0 is a set of extra permissions on top of the GPL-3.0, so its text alone is not the
 * whole license: when any entry is under it, the GPL-3.0 text follows the entries, once.
 */
function incorporatedGpl(components: readonly Component[]): string[] {
  if (!components.some((component) => /\bLGPL-3\.0/i.test(component.license))) return [];
  const [gpl = ''] = standardTexts('GPL-3.0-only') ?? [];
  return [
    `GPL-3.0\nThe GNU General Public License, version 3, which the LGPL-3.0 of the entries above incorporates.\n\n${gpl.trimEnd()}`,
  ];
}

export function thirdPartyNotices(shipped: Shipped): string {
  const components = sorted(
    [
      ...shipped.nodeModules.flatMap(installedPackages),
      ...shipped.metafiles.flatMap(bundledPackages),
      ...(shipped.osPackages === undefined ? [] : osPackages(shipped.osPackages)),
      ...shipped.extras.flatMap(extraComponents),
    ].filter((component) => !ownPackage.test(component.name)),
  );
  const missing: string[] = [];
  const entries = components.map((component) => {
    const licenseTexts =
      component.licenseTexts.length > 0
        ? component.licenseTexts
        : usable(component.license)
          ? standardTexts(component.license)
          : undefined;
    const exceptions = exceptionTexts(component.license);
    if (licenseTexts === undefined || exceptions === undefined || !usable(component.license)) {
      missing.push(`${component.name} ${component.version} (${component.foundAt})`);
      return '';
    }
    return entry(component, [...licenseTexts, ...exceptions], shipped.sourceArchive);
  });
  if (missing.length > 0) {
    throw new MissingLicenses(
      `no license found for ${missing.length === 1 ? 'this component' : 'these components'}, so no notices were written:\n${missing.map((line) => `  ${line}`).join('\n')}`,
    );
  }
  const preface = [
    'THIRD-PARTY SOFTWARE NOTICES',
    "PaperStack ships the outside software listed below. Each entry gives its name, version and license, its copyright line when it has one, the full text of its license, and any NOTICE text its authors ask to be passed on. The source code of every GPL, LGPL and MPL component of this version is in the source archive its entry points to. When an entry is under the LGPL-3.0, the GPL-3.0 text it incorporates comes last. PaperStack's own parts are not listed: their own LICENSE files cover them.",
  ].join('\n\n');
  return `${[preface, ...entries, ...incorporatedGpl(components)].join(`\n\n${rule}\n\n`)}\n`;
}
