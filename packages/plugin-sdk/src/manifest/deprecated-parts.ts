// The manifest's deprecated parts (ADR 0143): fields and extension points that still work for
// all of 1.x but have a replacement. The published JSON Schema marks each one `deprecated`, and
// the manifest check warns, once per part, when a manifest uses one, so `paperstack build` and
// `paperstack dev` print it.
import { type ExtensionPoint, extensionPoints } from './plugin-ui.js';

/** A deprecated part's mark: what to use instead, and the release it was deprecated in (`1.3`). */
export interface DeprecationMark {
  /** The replacement, as the warning names it after "use": `the "hidden" setting field`. */
  readonly use: string;
  /** The PaperStack release the part was deprecated in, such as `1.3`. */
  readonly since: string;
}

/** The manifest's deprecated parts, each with its mark. */
export interface DeprecatedParts {
  /**
   * Fields by their path, written as the release check's versions page names them: a top-level
   * field (`description`), a field of an object (`ui.css`) or of each entry of a list
   * (`commands[].confirm`).
   */
  readonly fields: Readonly<Record<string, DeprecationMark>>;
  /** Extension points by name (`document.toolbar`). */
  readonly extensionPoints: Readonly<Partial<Record<ExtensionPoint, DeprecationMark>>>;
}

/** This SDK's deprecated parts: none yet. */
export const deprecatedParts: DeprecatedParts = { fields: {}, extensionPoints: {} };

/** The sentence after a deprecated part: its release, its replacement, and until when it works. */
export const deprecationLine = ({ use, since }: DeprecationMark): string =>
  `deprecated since PaperStack ${since}: use ${use} instead. It works until PaperStack 2.0.`;

/** The steps of a field's `path`: `commands[].confirm` is `commands`, `confirm` (lists are gone into). */
export const stepsOf = (path: string): string[] => path.replaceAll('[]', '').split('.');

/** The values reached from `value` along `steps`, going into each entry of a list on the way. */
function reached(value: unknown, steps: readonly string[]): unknown[] {
  if (Array.isArray(value)) return value.flatMap((entry) => reached(entry, steps));
  const [step, ...rest] = steps;
  if (step === undefined) return [value];
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, step)) return [];
  return reached((value as Record<string, unknown>)[step], rest);
}

/** The `ui` path of an extension point's list: `document.toolbar` is `ui.toolbar`. */
export const pathOfPoint = (point: ExtensionPoint): string => `ui.${extensionPoints[point].list}`;

/**
 * One warning for each part of `deprecated` that the manifest `fields` uses (the plugin named
 * `plugin`), each naming the part, its replacement and the release it was deprecated in.
 */
export function deprecatedPartWarnings(
  plugin: string,
  fields: Record<string, unknown>,
  deprecated: DeprecatedParts,
): string[] {
  const uses = (path: string) => reached(fields, stepsOf(path)).length > 0;
  return [
    ...Object.entries(deprecated.fields).flatMap(([path, mark]) =>
      uses(path) ? [`${plugin} uses "${path}", ${deprecationLine(mark)}`] : [],
    ),
    ...Object.entries(deprecated.extensionPoints).flatMap(([point, mark]) =>
      uses(pathOfPoint(point as ExtensionPoint))
        ? [`${plugin} uses the extension point ${point}, ${deprecationLine(mark)}`]
        : [],
    ),
  ];
}
