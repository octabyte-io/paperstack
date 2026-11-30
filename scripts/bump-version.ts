// Text edits `pnpm release` makes: the version in each package.json, the version and `paperstack` range
// of each official plugin built into the api image (versioned with PaperStack, ADR 0118), and the two
// PaperStack image pins in compose.yaml. They edit the text in place so formatting and key order stay as
// they are.

import { readFileSync } from 'node:fs';

/**
 * The names of the official plugins built into the api image, each always at PaperStack's version
 * and fitting only it: the api's build fails otherwise. Read from the api's own list of them
 * (`apps/api/built-in-plugins.json`), the one list of built-in plugins.
 */
export const builtInPluginNames: readonly string[] = JSON.parse(
  readFileSync(new URL('../apps/api/built-in-plugins.json', import.meta.url), 'utf8'),
) as string[];

/** The folders of the built-in plugins. */
export const builtInPluginFolders: readonly string[] = builtInPluginNames.map(
  (name) => `plugins/${name}`,
);

/** Sets the top-level string field `field` (the first one, at two-space indent) of the JSON `file`. */
function setTopLevel(json: string, field: string, file: string, value: string): string {
  const pattern = new RegExp(`^( {2}"${field}":\\s*)"[^"]*"`, 'm');
  if (!pattern.test(json)) {
    throw new Error(`${file} has no "${field}" field`);
  }
  return json.replace(pattern, `$1"${value}"`);
}

/** Sets the top-level `"version"` of a package.json or a plugin manifest. */
export function setPackageVersion(packageJson: string, version: string): string {
  return setTopLevel(packageJson, 'version', 'package.json', version);
}

/** Sets the top-level `"paperstack"` range of a plugin manifest to exactly `version`. */
export function setPaperstackRange(manifest: string, version: string): string {
  return setTopLevel(manifest, 'paperstack', 'manifest.json', version);
}

/**
 * Sets each plugin among `builtInNames` that a plugin manifest's top-level `requires` names to
 * `>=version`: a built-in plugin needs the others shipped in the same release or later. Keeps a
 * manifest that needs none as it is.
 */
export function setBuiltInNeeds(
  manifest: string,
  version: string,
  builtInNames: readonly string[],
): string {
  return manifest.replace(
    /^( {2}"requires":\s*\{)([^}]*)\}/m,
    (_, start: string, needs: string) => {
      const set = needs.replace(/("([^"]+)":\s*)"[^"]*"/g, (need, key: string, name: string) =>
        builtInNames.includes(name) ? `${key}">=${version}"` : need,
      );
      return `${start}${set}}`;
    },
  );
}

/** Pins `ghcr.io/octabyte-io/paperstack-api` and `-web` in compose.yaml to `version`. */
export function setImageVersions(compose: string, version: string): string {
  const pattern = /^(\s*image:\s*ghcr\.io\/octabyte-io\/paperstack-(api|web)):\S+$/gm;
  const found = [...compose.matchAll(pattern)].map((match) => match[2]).sort();
  if (found.join() !== 'api,web') {
    throw new Error(
      'compose.yaml: expected the paperstack-api and paperstack-web image lines once each',
    );
  }
  return compose.replace(pattern, `$1:${version}`);
}
