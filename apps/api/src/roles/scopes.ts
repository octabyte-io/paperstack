import type { MembershipRole } from '../database/schema/index.js';
import { type Action, actionsOf } from './actions.js';

// What an access token may be used for (see the glossary's Scope): each scope gives a fixed set of
// actions, and every action a token can reach is in exactly one scope. Actions in no scope can
// never be done through a token. The scope a call needs comes from the action its endpoint already
// names; the caller's role is still checked on top.

/** Every scope, in the order the making form lists them. */
export const scopes = [
  'documents:read',
  'documents:write',
  'folders:write',
  'tags:write',
  'fields:write',
  'access:write',
  'trash:delete',
  'team:read',
  'audit:read',
] as const;

export type Scope = (typeof scopes)[number];

/** The actions each scope gives, before what `documents:read` adds to the others. */
export const scopeActions: Record<Scope, readonly Action[]> = {
  'documents:read': ['documents.view', 'documents.download', 'organization.export'],
  'documents:write': ['documents.upload', 'documents.edit', 'documents.delete'],
  'folders:write': ['folders.manage', 'folders.delete'],
  'tags:write': ['tags.create', 'tags.manage'],
  'fields:write': ['fields.manage'],
  'access:write': ['documents.manageAccess', 'folders.manageAccess'],
  'trash:delete': ['trash.deleteForGood'],
  'team:read': ['team.view'],
  'audit:read': ['audit.view'],
};

/** Actions no scope gives: a person does them in a browser, never through a token. */
export const noScopeActions: readonly Action[] = [
  'team.invite',
  'team.changeRole',
  'team.deactivate',
  'organization.editSettings',
  'email.sendTest',
  'accessTokens.manageAll',
  'plugins.manage',
  'system.view',
];

/** The scope giving `action`, or none for an action a token can never do. */
export const scopeOf = (action: Action): Scope | undefined =>
  scopes.find((scope) => scopeActions[scope].includes(action));

/**
 * Whether a token holding `held` may do what `scope` gives: any `*:write` scope and
 * `trash:delete` also give everything `documents:read` does.
 */
export function scopesCover(held: readonly Scope[], scope: Scope): boolean {
  if (held.includes(scope)) return true;
  return (
    scope === 'documents:read' &&
    held.some((other) => other.endsWith(':write') || other === 'trash:delete')
  );
}

/**
 * The scopes `role` may put on a token: those giving at least one action the role holds, in the
 * order of {@link scopes}. Viewers get only `documents:read`.
 */
export function scopesRoleMayPick(role: MembershipRole): Scope[] {
  const held = new Set(actionsOf(role));
  return scopes.filter((scope) => scopeActions[scope].some((action) => held.has(action)));
}

/**
 * The scopes among `values` (as a token's row or a making form holds them), in the order of
 * {@link scopes}; anything that isn't a scope is dropped, so a token never holds more than it may.
 */
export const scopesAmong = (values: readonly string[]): Scope[] =>
  scopes.filter((scope) => values.includes(scope));
