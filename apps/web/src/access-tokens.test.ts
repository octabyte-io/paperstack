import { describe, expect, it } from 'vitest';
import { scopeChoices } from './access-tokens';
import type { SignedIn } from './signed-in';

const person = (role: SignedIn['membership']['role'], can: SignedIn['can']): SignedIn => ({
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can,
  topLevel: 'view',
});

/** The scopes a person may pick, and the reasons the others are greyed. */
function split(signedIn: SignedIn) {
  const choices = scopeChoices(signedIn);
  return {
    pickable: choices.filter((choice) => choice.blocked === undefined).map(({ scope }) => scope),
    blocked: Object.fromEntries(
      choices.flatMap(({ scope, blocked }) => (blocked === undefined ? [] : [[scope, blocked]])),
    ),
  };
}

describe('the scope checklist', () => {
  it('lets a Viewer pick only documents:read', () => {
    const { pickable, blocked } = split(person('viewer', ['documents.view', 'documents.download']));

    expect(pickable).toEqual(['documents:read']);
    expect(blocked['documents:write']).toBe("Your role (Viewer) can't change documents.");
  });

  it('lets a Member pick every scope but fields, trash, team and audit', () => {
    const { pickable, blocked } = split(
      person('member', [
        'documents.view',
        'documents.download',
        'documents.upload',
        'documents.edit',
        'documents.delete',
        'documents.manageAccess',
        'folders.manage',
        'folders.manageAccess',
        'folders.delete',
        'tags.create',
        'tags.manage',
      ]),
    );

    expect(pickable).toEqual([
      'documents:read',
      'documents:write',
      'folders:write',
      'tags:write',
      'access:write',
    ]);
    expect(blocked['audit:read']).toBe("Your role (Member) can't see the audit log.");
    expect(Object.keys(blocked)).toEqual([
      'fields:write',
      'trash:delete',
      'team:read',
      'audit:read',
    ]);
  });
});
