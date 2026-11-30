// The plugin manifest rules (see the ADR on a plugin describing itself in manifest.json), in one
// place: the manifest check and the published JSON Schema are both made from what is here, so they
// give the same answer.

/** The fields a manifest must have, in the order problems are listed. */
export const requiredFields = [
  'name',
  'version',
  'displayName',
  'paperstack',
  'scopes',
  'events',
] as const;

/** The fields a manifest may have. */
export const optionalFields = [
  'description',
  'settings',
  'jobs',
  'commands',
  'calls',
  'ui',
  'requires',
  'experimental',
] as const;

/** The one extra field allowed: where an editor finds the schema. It is ignored. */
export const ignoredField = '$schema';

/** A plugin name's length. */
export const nameLength = { min: 2, max: 40 } as const;

/** A plugin name: lowercase letters, digits and single dashes, from a letter, not ending in a dash. */
export const namePattern = '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$';

// The parts of a semantic version and of an npm-style range, as semver.org and npm's grammar spell them.
const number = String.raw`(?:0|[1-9]\d*)`;
const preReleasePart = String.raw`(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)`;
const preRelease = String.raw`(?:-${preReleasePart}(?:\.${preReleasePart})*)`;
const build = String.raw`(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)`;
const anyNumber = String.raw`(?:[xX*]|${number})`;
const partial = String.raw`${anyNumber}(?:\.${anyNumber}(?:\.${anyNumber}${preRelease}?${build}?)?)?`;
const simple = String.raw`(?:<=|>=|<|>|=|~|\^)?${partial}`;
const range = String.raw`(?:${partial} - ${partial}|${simple}(?: ${simple})*)`;

/** A semantic version, prereleases allowed: `1.2.0`, `1.2.0-beta.1`. */
export const versionPattern = String.raw`^${number}\.${number}\.${number}${preRelease}?${build}?$`;

/** An npm-style range of PaperStack versions: `^0.9.0`, `>=0.9.0 <0.10.0`, `0.9.x || 1.x`. */
export const rangePattern = String.raw`^${range}(?: *\|\| *${range})*$`;
