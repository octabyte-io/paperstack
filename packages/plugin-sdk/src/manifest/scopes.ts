// The scopes a plugin may ask for: the same 9 an access token holds (see the ADR on plugins asking
// for access-token scopes). The api keeps its own list of the same scopes, and its tests check the
// two stay the same.

/** Every scope, in the order PaperStack lists them. */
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

/**
 * The scopes that give what `scope` gives: itself, and for `documents:read` also every `*:write`
 * scope and `trash:delete` ("write includes read").
 */
export const scopesGiving = (scope: Scope): Scope[] =>
  scopes.filter(
    (held) =>
      held === scope ||
      (scope === 'documents:read' && (held.endsWith(':write') || held === 'trash:delete')),
  );
