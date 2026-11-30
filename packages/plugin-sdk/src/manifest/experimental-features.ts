// The experimental manifest features (see the ADR on experimental parts being reached only on purpose): parts
// of the manifest a plugin may use only when it lists the feature in its `experimental` field, so opting in is
// always a choice. An experimental feature may change or go in any minor release (never a patch), with a line
// in the release notes, and the manifest schema check skips its part of the JSON Schema.

/** An experimental manifest feature, named as a plugin lists it (`document.preview`). */
export interface ExperimentalFeature {
  readonly name: string;
  /** Whether a manifest, its fields as written, uses the feature. */
  readonly usedBy: (fields: Readonly<Record<string, unknown>>) => boolean;
}

/**
 * Every experimental manifest feature; none at 1.0. Each one's part of the manifest JSON Schema carries
 * `"x-experimental": "<its name>"`. When one graduates, or is removed, it leaves this list; a manifest still
 * listing it stays accepted.
 */
export const experimentalFeatures: readonly ExperimentalFeature[] = [];

const listProblem = '"experimental" must be a list of the experimental features the plugin uses';

/** The problem with an `experimental` field that is no list of names, if it isn't. */
export const experimentalListProblems = (value: unknown): string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string') ? [] : [listProblem];

/** The features among `features` that `fields` (a manifest as written) uses without listing them. */
export function unlistedFeatures(
  fields: Readonly<Record<string, unknown>>,
  features: readonly ExperimentalFeature[],
): string[] {
  const listed = Array.isArray(fields.experimental) ? fields.experimental : [];
  return features
    .filter((feature) => feature.usedBy(fields) && !listed.includes(feature.name))
    .map(
      ({ name }) =>
        `The manifest uses the experimental feature "${name}": add it to "experimental" to use it, as in "experimental": ["${name}"]`,
    );
}
