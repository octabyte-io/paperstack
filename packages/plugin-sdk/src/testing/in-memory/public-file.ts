// What the test environment reads from PaperStack's public OpenAPI file, the one source the real
// api's docs and the api-client are made from: each public operation (its route, operation id,
// scope, roles and input), the answer schemas, and each error code's status from the file's own
// Errors table. The `/testing` build bundles the file in, so the published SDK carries the copy of
// the PaperStack it stands for.
import publicFile from '../../../../../apps/api/openapi.public.json' with { type: 'json' };

import type { Role } from '../../roles.js';
import { type Scope, scopes } from '../../manifest/scopes.js';

/** A JSON Schema as the public file writes one, read loosely. */
export interface Schema {
  readonly $ref?: string;
  readonly type?: string | readonly string[];
  readonly enum?: readonly unknown[];
  readonly const?: unknown;
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
  readonly items?: Schema;
  readonly anyOf?: readonly Schema[];
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly default?: unknown;
}

/** One query or path parameter of an operation. */
export interface Parameter {
  readonly name: string;
  readonly in: 'query' | 'path';
  readonly required?: boolean;
  readonly schema: Schema;
}

/** One public operation, as the file describes it. */
export interface Operation {
  readonly id: string;
  readonly method: string;
  /** Its path with `{name}` for each path value, such as `/api/v1/documents/{id}`. */
  readonly path: string;
  /** The scope a token needs; none when any token may call it. */
  readonly scope: Scope | undefined;
  /** The roles a person needs; every role when any may call it. */
  readonly roles: readonly Role[];
  /** About the person calling: never for a plugin (`403 not_for_plugins`). */
  readonly personOnly: boolean;
  /** Only for a plugin's own plugin token: never for a person (`403 plugin_only`). */
  readonly pluginOnly: boolean;
  readonly parameters: readonly Parameter[];
  /** The JSON body's schema; none when it takes no JSON body. */
  readonly jsonBody: Schema | undefined;
}

interface FileOperation {
  operationId: string;
  description?: string;
  parameters?: Parameter[];
  requestBody?: { content: Record<string, { schema: Schema }> };
  responses: Record<string, { description: string }>;
}

const httpMethods = new Set(['get', 'put', 'post', 'delete', 'patch']);

const allRoles: readonly Role[] = ['owner', 'admin', 'member', 'viewer'];

/** The scope a description's "Token scope: `x`." names; none for "any token". */
function scopeIn(description: string): Scope | undefined {
  const named = /Token scope: `([a-z]+:[a-z]+)`/u.exec(description)?.[1];
  return scopes.find((scope) => scope === named);
}

/** The roles a description's "Roles: Owner, Admin." names; every role for "Roles: any.". */
function rolesIn(description: string): readonly Role[] {
  const named = /Roles: ([^.]+)\./u.exec(description)?.[1] ?? 'any';
  if (named === 'any') return allRoles;
  const listed = named.split(', ').map((role) => role.toLowerCase());
  return allRoles.filter((role) => listed.includes(role));
}

/** Every public operation in the file. */
export const operations: readonly Operation[] = Object.entries(
  publicFile.paths as unknown as Record<string, Record<string, FileOperation>>,
).flatMap(([path, item]) =>
  Object.entries(item)
    .filter(([method]) => httpMethods.has(method))
    .map(([method, operation]): Operation => {
      const description = operation.description ?? '';
      return {
        id: operation.operationId,
        method: method.toUpperCase(),
        path,
        scope: scopeIn(description),
        roles: rolesIn(description),
        personOnly: JSON.stringify(operation.responses).includes('(not_for_plugins)'),
        pluginOnly: JSON.stringify(operation.responses).includes('(plugin_only)'),
        parameters: operation.parameters ?? [],
        jsonBody: operation.requestBody?.content['application/json']?.schema,
      };
    }),
);

const schemas = publicFile.components.schemas as unknown as Record<string, Schema>;

/** The schema `schema` points to with its `$ref`, or `schema` itself. */
export const resolved = (schema: Schema): Schema =>
  schema.$ref === undefined ? schema : resolved(schemas[schema.$ref.split('/').at(-1) ?? ''] ?? {});

/** Each error code's status, read from the Errors table of the file's guide. */
const statuses = new Map(
  [...publicFile.info.description.matchAll(/^\| `([a-z_]+)` \| (\d{3}) \|/gmu)].map(
    ([, code = '', status = '']) => [code, Number(status)],
  ),
);

/** The status PaperStack always sends `code` with; throws for a code PaperStack doesn't have. */
export function statusOf(code: string): number {
  const status = statuses.get(code);
  if (status === undefined) throw new Error(`PaperStack has no error code ${code}.`);
  return status;
}
