import { describe, expect, it } from 'vitest';
import { can, type SignedIn } from './signed-in';

const viewer: SignedIn = {
  user: { id: 'u1', name: 'Vic Viewer', email: 'vic@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role: 'viewer' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: ['documents.view', 'documents.download'],
  topLevel: 'download',
};

describe('what the signed-in person may do', () => {
  it('answers yes for an action in their can list', () => {
    expect(can(viewer, 'documents.view')).toBe(true);
    expect(can(viewer, 'documents.download')).toBe(true);
  });

  it('answers no for an action missing from it', () => {
    expect(can(viewer, 'documents.upload')).toBe(false);
    expect(can(viewer, 'team.view')).toBe(false);
  });

  it('answers no when nobody is signed in', () => {
    expect(can(undefined, 'documents.view')).toBe(false);
  });
});
