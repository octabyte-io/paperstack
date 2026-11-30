// What the root scripts' own JSON Schema checkers (event catalogue, plugin manifest) share for reading a schema.

/** A JSON Schema, read loosely: the checkers never import the code that writes it. */
export type Schema = Record<string, unknown>;

/** The mark of an experimental part, in a schema or on an OpenAPI operation (see the ADR on experimental parts). */
export const experimentalMark = 'x-experimental';

export const isSchema = (value: unknown): value is Schema =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether a manifest schema part is experimental: its mark names the feature it belongs to. */
export const isExperimentalPart = (value: unknown): boolean =>
  isSchema(value) && typeof value[experimentalMark] === 'string' && value[experimentalMark] !== '';

/** A listed value as a check message shows it: a string as is, anything else as JSON, in backticks. */
export const shown = (value: unknown) =>
  `\`${typeof value === 'string' ? value : JSON.stringify(value)}\``;

/** The listed values a schema allows (`enum` or `const`), or `undefined` when it doesn't list them. */
export function valuesOf(schema: Schema): unknown[] | undefined {
  if (Array.isArray(schema.enum)) return schema.enum as unknown[];
  if ('const' in schema) return [schema.const];
  return undefined;
}
