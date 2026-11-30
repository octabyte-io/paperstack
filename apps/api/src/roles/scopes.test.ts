import {
  type Action as PluginAction,
  checkManifest,
  type Scope as PluginScope,
} from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { type Action, actions } from './actions.js';
import {
  noScopeActions,
  type Scope,
  scopeActions,
  scopes,
  scopesCover,
  scopesRoleMayPick,
} from './scopes.js';

describe('the scope table', () => {
  it('puts every action in exactly one scope, or on the no-scope list', () => {
    const placed = [...Object.values(scopeActions).flat(), ...noScopeActions];

    expect([...placed].sort()).toEqual([...actions].sort());
  });

  it("never lets a token invite, change roles, deactivate, edit settings, send a test email, manage everyone's tokens, manage plugins or see the System page", () => {
    expect([...noScopeActions].sort()).toEqual([
      'accessTokens.manageAll',
      'email.sendTest',
      'organization.editSettings',
      'plugins.manage',
      'system.view',
      'team.changeRole',
      'team.deactivate',
      'team.invite',
    ]);
  });

  it('has the nine scopes', () => {
    expect(scopes).toEqual([
      'documents:read',
      'documents:write',
      'folders:write',
      'tags:write',
      'fields:write',
      'access:write',
      'trash:delete',
      'team:read',
      'audit:read',
    ]);
  });

  it.each([
    ['owner', 9],
    ['admin', 9],
  ] as const)('lets an %s pick all %i scopes', (role, count) => {
    expect(scopesRoleMayPick(role)).toHaveLength(count);
  });

  it('lets a Member pick all but fields:write, trash:delete, team:read and audit:read', () => {
    expect(scopesRoleMayPick('member')).toEqual([
      'documents:read',
      'documents:write',
      'folders:write',
      'tags:write',
      'access:write',
    ]);
  });

  it('lets a Viewer pick only documents:read', () => {
    expect(scopesRoleMayPick('viewer')).toEqual(['documents:read']);
  });
});

describe("the Plugin SDK's scopes", () => {
  /** A manifest asking for `scope` and hearing `events`. */
  const manifest = (scope: Scope, events: string[]) => ({
    name: 'hello',
    version: '1.0.0',
    displayName: 'Hello',
    paperstack: '^0.9.0',
    scopes: [scope],
    events,
  });

  it('are the scopes an access token holds', () => {
    expectTypeOf<PluginScope>().toEqualTypeOf<Scope>();
    expect(scopes.filter((scope) => !checkManifest(manifest(scope, [])).ok)).toEqual([]);
  });

  it.each(scopes)('let %s hear document events exactly when it covers documents:read', (scope) => {
    expect(checkManifest(manifest(scope, ['document.created'])).ok).toBe(
      scopesCover([scope], 'documents:read'),
    );
  });
});

describe("the Plugin SDK's actions", () => {
  it('are the role table’s actions but the api’s own, each one a change call may need', () => {
    const callNeeding = (needs: string) => ({
      name: 'hello',
      version: '1.0.0',
      displayName: 'Hello',
      paperstack: '^0.9.0',
      scopes: [],
      events: [],
      calls: [{ key: 'hello', label: 'Say hello', kind: 'change', needs }],
    });

    expectTypeOf<PluginAction>().toEqualTypeOf<Exclude<Action, 'system.view'>>();
    // Settings → System is PaperStack's own: no plugin may name its action.
    expect(actions.filter((action) => !checkManifest(callNeeding(action)).ok)).toEqual([
      'system.view',
    ]);
  });
});
