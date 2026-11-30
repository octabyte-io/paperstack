// Whether an answer fits the JSON Schema it was asked in. AI asks for strict schema-checked answers,
// yet checks each answer itself all the same, as a server may ignore the schema. Only the part of
// JSON Schema that strict answers allow is read: `type`, `properties`, `required`,
// `additionalProperties: false`, `items`, `enum`, `const` and `maxLength`; anything else is ignored.
import type { JsonValue } from '@octabyte-io/paperstack-plugin-sdk';

/** A JSON Schema as AI writes one. */
export type JsonSchema = { readonly [keyword: string]: JsonValue };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const typeOf = (value: unknown): string => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
};

/** Whether a value of JSON type `actual` is of the schema's `type`, one name or a list. */
const typeFits = (actual: string, wanted: JsonValue | undefined): boolean => {
  if (wanted === undefined) return true;
  const names = Array.isArray(wanted) ? wanted : [wanted];
  return names.some((name) => name === actual || (name === 'number' && actual === 'integer'));
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function objectFits(value: Record<string, unknown>, schema: JsonSchema): boolean {
  const properties = isRecord(schema['properties']) ? schema['properties'] : {};
  const required = Array.isArray(schema['required']) ? schema['required'] : [];
  if (!required.every((name) => typeof name === 'string' && Object.hasOwn(value, name))) {
    return false;
  }
  return Object.entries(value).every(([name, item]) => {
    const property = properties[name];
    if (property === undefined) return schema['additionalProperties'] !== false;
    return fitsSchema(item, property as JsonSchema);
  });
}

/** Whether `value` fits `schema`. */
export function fitsSchema(value: unknown, schema: JsonSchema): boolean {
  if (!typeFits(typeOf(value), schema['type'])) return false;
  const choices = schema['enum'];
  if (Array.isArray(choices) && !choices.some((choice) => same(choice, value))) return false;
  if ('const' in schema && !same(schema['const'], value)) return false;
  const most = schema['maxLength'];
  if (typeof value === 'string' && typeof most === 'number' && Array.from(value).length > most) {
    return false;
  }
  if (Array.isArray(value)) {
    const items = schema['items'];
    return !isRecord(items) || value.every((item) => fitsSchema(item, items));
  }
  return !isRecord(value) || objectFits(value, schema);
}
