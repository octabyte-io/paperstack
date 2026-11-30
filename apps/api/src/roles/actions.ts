import {
  type Action as PluginAction,
  actions as pluginActions,
} from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { roleHolds as pluginRoleHolds } from '@octabyte-io/paperstack-plugin-sdk/core';
import { applyDecorators, HttpStatus, SetMetadata } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { ProblemException, problemContent } from '../api-pattern/problem.js';
import { type MembershipRole, membershipRoles } from '../database/schema/index.js';

// Who may do what (see the ADR on our own role guard): each role holds a fixed set of actions. The
// table lives in the Plugin SDK, so a plugin's own tests follow the very same rules; this file is
// the api's only way to it. Every signed-in endpoint names what it needs: `@Needs()` an action, or
// `@AnyRole()`. The signed-in guard refuses a role that doesn't hold the action, and the api
// refuses to start while an endpoint has neither label.

/**
 * The actions only PaperStack's own pages name, never a plugin (not in a manifest's `needs` nor a
 * plugin screen's `can`, so the SDK's 1.x list stays as it is): `system.view`, Settings → System,
 * held by the Owner and Admins.
 */
const ownActions = ['system.view'] as const;

/** One thing a role may do in PaperStack, such as `documents.edit` or `system.view`. */
export type Action = PluginAction | (typeof ownActions)[number];

/** Every action, the SDK's first, in the order the `can` list gives them. */
export const actions: readonly [Action, ...Action[]] = [...pluginActions, ...ownActions];

/** Whether `role` holds `action`: the SDK's table, and the Owner and Admins for the api's own. */
export function roleHolds(role: MembershipRole, action: Action): boolean {
  return (ownActions as readonly string[]).includes(action)
    ? role === 'owner' || role === 'admin'
    : pluginRoleHolds(role, action as PluginAction);
}

export const needsKey = 'paperstack:needs';
export const anyRoleKey = 'paperstack:any-role';

/** Lets only roles holding `action` call an endpoint; any other gets `403 not_allowed`. */
export const Needs = (action: Action) =>
  applyDecorators(
    SetMetadata(needsKey, action),
    ApiResponse({
      status: HttpStatus.FORBIDDEN,
      description: "The caller's role doesn't allow this (not_allowed)",
      content: problemContent,
    }),
  );

/** Lets anyone signed in call an endpoint, whatever their role. */
export const AnyRole = () => SetMetadata(anyRoleKey, true);

/** The actions `role` holds, in the order of {@link actions}. */
export function actionsOf(role: MembershipRole): Action[] {
  return actions.filter((action) => roleHolds(role, action));
}

/** The roles holding `action`, Owner first. */
export const rolesHolding = (action: Action): MembershipRole[] =>
  membershipRoles.filter((role) => roleHolds(role, action));

/** The refusal of a role that doesn't hold an action, never saying which action or role. */
export const notAllowed = () =>
  new ProblemException(HttpStatus.FORBIDDEN, 'not_allowed', "Your role doesn't allow this.");

/**
 * Refuses `role` unless it holds `action`, never saying which action or role. An endpoint that
 * names no action (`undefined`) is refused too: the start-up check keeps that from happening.
 */
export function checkRoleHolds(role: MembershipRole, action: Action | undefined): void {
  if (action === undefined || !roleHolds(role, action)) throw notAllowed();
}
