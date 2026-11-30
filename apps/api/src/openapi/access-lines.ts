import type { Reflector } from '@nestjs/core';
import type { OpenAPIObject } from '@nestjs/swagger';
import type { Route } from '../api-pattern/routes.js';
import { type Action, anyRoleKey, needsKey, rolesHolding } from '../roles/actions.js';
import { roleWords } from '../roles/role-words.js';
import { scopeOf } from '../roles/scopes.js';
import { isPublicKey } from '../sessions/signed-in.js';
import { methods, routeOf } from './document-routes.js';

/**
 * The line saying what an access token and its user need to call a route, worked out from its
 * `@Needs()` or `@AnyRole()` label, the role table and the scope table, never naming the action:
 * "Token scope: `tags:write`. Roles: Owner, Admin, Member." None for a route with neither label
 * (the api's start refuses that) or one a token can never call.
 */
export function accessLineOf(reflector: Reflector, targets: Route['targets']): string | undefined {
  if (reflector.getAllAndOverride<boolean | undefined>(isPublicKey, targets)) {
    return 'Token scope: none needed, no sign-in. Roles: anyone.';
  }
  if (reflector.getAllAndOverride<boolean | undefined>(anyRoleKey, targets)) {
    return 'Token scope: any token, no scope needed. Roles: any.';
  }
  const action = reflector.getAllAndOverride<Action | undefined>(needsKey, targets);
  const scope = action && scopeOf(action);
  if (!action || !scope) return undefined;
  const roles = rolesHolding(action).map((role) => roleWords[role]);
  return `Token scope: \`${scope}\`. Roles: ${roles.join(', ')}.`;
}

/** Ends the description of each operation `lines` holds a line for with that line. */
export function declareAccessLines(document: OpenAPIObject, lines: Map<string, string>): void {
  for (const [path, item] of Object.entries(document.paths)) {
    for (const method of methods) {
      const operation = item[method];
      const line = lines.get(routeOf(path, method));
      if (!operation || !line) continue;
      operation.description = operation.description ? `${operation.description}\n\n${line}` : line;
    }
  }
}
