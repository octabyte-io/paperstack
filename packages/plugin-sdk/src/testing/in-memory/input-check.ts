// Checks a call's input against what the public OpenAPI file says it takes, as the real api's input
// checks do: each bad field becomes one entry of a `400 validation_failed`, worded as the api words
// its own (only the wording of a message may differ). Query values are read into their schema's
// type on the way, with each schema's default filled in.
import { type Operation, type Parameter, resolved, type Schema } from './public-file.js';
import { type FieldError, validationFailed } from './refusal.js';

const typeWords: Readonly<Record<string, string>> = {
  string: 'string',
  integer: 'number',
  number: 'number',
  boolean: 'boolean',
  array: 'array',
  object: 'object',
};

/** The JSON Schema type of `value`. */
function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

const fits = (type: string, value: unknown) =>
  type === typeOf(value) || (type === 'number' && typeOf(value) === 'integer');

/** What is wrong with a value of the right type, by the schema's own limits. */
function limitProblem(schema: Schema, value: unknown): string | undefined {
  if (schema.enum && !schema.enum.includes(value)) {
    return `Must be one of ${schema.enum.map((option) => JSON.stringify(option)).join(', ')}.`;
  }
  if (typeof value === 'string') {
    if (value === '' && (schema.minLength ?? 0) > 0) return 'Required.';
    const length = Array.from(value).length;
    if (schema.minLength !== undefined && length < schema.minLength) {
      return `Must be at least ${String(schema.minLength)} characters.`;
    }
    if (schema.maxLength !== undefined && length > schema.maxLength) {
      return `Must be at most ${String(schema.maxLength)} characters.`;
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      return `Must be at least ${String(schema.minimum)}.`;
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      return `Must be at most ${String(schema.maximum)}.`;
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      return `Must hold at least ${String(schema.minItems)}.`;
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      return `Must hold at most ${String(schema.maxItems)}.`;
    }
  }
  return undefined;
}

/** Every problem with `value` against `schema`, at the dotted field `field`. */
function problemsOf(given: Schema, value: unknown, field: string): FieldError[] {
  const schema = resolved(given);
  if (schema.anyOf) {
    const each = schema.anyOf.map((option) => problemsOf(option, value, field));
    return each.some((problems) => problems.length === 0) ? [] : (each[0] ?? []);
  }
  const types = schema.type === undefined ? [] : [schema.type].flat();
  if (value === undefined) return [{ field, message: 'Required.' }];
  if (types.length > 0 && !types.some((type) => fits(type, value))) {
    const wanted = types.find((type) => type !== 'null') ?? 'null';
    return [{ field, message: `Must be a ${typeWords[wanted] ?? wanted}.` }];
  }
  const limit = limitProblem(schema, value);
  if (limit) return [{ field, message: limit }];
  const at = (key: string | number) => (field === '' ? String(key) : `${field}.${String(key)}`);
  if (Array.isArray(value) && schema.items) {
    const items = schema.items;
    return value.flatMap((item: unknown, index) => problemsOf(items, item, at(index)));
  }
  if (typeOf(value) === 'object' && schema.properties) {
    const fields = value as Record<string, unknown>;
    const properties = schema.properties;
    const unknown = Object.keys(fields)
      .filter((key) => !Object.hasOwn(properties, key) && schema.additionalProperties === false)
      .map((key) => ({ field: at(key), message: 'Unknown field.' }));
    const known = Object.entries(properties).flatMap(([key, property]) =>
      fields[key] === undefined
        ? schema.required?.includes(key)
          ? [{ field: at(key), message: 'Required.' }]
          : []
        : problemsOf(property, fields[key], at(key)),
    );
    return [...unknown, ...known];
  }
  return [];
}

/** A query value read as its schema's type: a whole number from its text, a list from its repeats. */
function queryValue(parameter: Parameter, values: readonly string[]): unknown {
  const schema = resolved(parameter.schema);
  if (schema.type === 'array') return values.length === 0 ? undefined : values;
  const [value] = values;
  if (value === undefined) return schema.default;
  if (schema.type === 'integer' || schema.type === 'number') {
    return value.trim() === '' ? value : Number(value);
  }
  if (schema.type === 'boolean') return value === 'true' ? true : value === 'false' ? false : value;
  return value;
}

/** A call's input, read and checked. */
export interface CheckedInput {
  readonly query: Readonly<Record<string, unknown>>;
  readonly body: unknown;
}

/**
 * Reads `search` into the operation's query (unknown names refused, as the real api's strict query
 * schemas refuse them) and checks it and the JSON `body`; throws `400 validation_failed` listing
 * every bad field.
 */
export function checkedInput(
  operation: Operation,
  search: URLSearchParams,
  body: unknown,
): CheckedInput {
  const inQuery = operation.parameters.filter((parameter) => parameter.in === 'query');
  const query: Record<string, unknown> = {};
  const problems: FieldError[] = [];
  for (const name of new Set(search.keys())) {
    if (!inQuery.some((parameter) => parameter.name === name)) {
      problems.push({ field: name, message: 'Unknown field.' });
    }
  }
  for (const parameter of inQuery) {
    const value = queryValue(parameter, search.getAll(parameter.name));
    if (value === undefined && !parameter.required) continue;
    query[parameter.name] = value;
    problems.push(...problemsOf(parameter.schema, value, parameter.name));
  }
  if (operation.jsonBody) problems.push(...problemsOf(operation.jsonBody, body, ''));
  if (problems.length > 0) throw validationFailed(problems);
  return { query, body };
}
