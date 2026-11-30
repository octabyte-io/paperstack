import { describe, expect, it } from 'vitest';

import { sectionProps } from './index.js';

/** What each role may do, spelled out by hand from PaperStack's role table. */
const roleTable = {
  owner: [
    'documents.view',
    'documents.download',
    'documents.upload',
    'documents.edit',
    'documents.delete',
    'documents.manageAccess',
    'trash.deleteForGood',
    'folders.manage',
    'folders.delete',
    'folders.manageAccess',
    'tags.create',
    'tags.manage',
    'fields.manage',
    'team.view',
    'team.invite',
    'team.changeRole',
    'team.deactivate',
    'organization.editSettings',
    'organization.export',
    'email.sendTest',
    'audit.view',
    'accessTokens.manageAll',
    'plugins.manage',
  ],
  member: [
    'documents.view',
    'documents.download',
    'documents.upload',
    'documents.edit',
    'documents.delete',
    'documents.manageAccess',
    'folders.manage',
    'folders.manageAccess',
    'tags.create',
  ],
  viewer: ['documents.view', 'documents.download'],
} as const;
const everyAction = roleTable.owner;

describe('sectionProps', () => {
  it.each([
    ['owner', roleTable.owner],
    ['admin', roleTable.owner],
    ['member', roleTable.member],
    ['viewer', roleTable.viewer],
  ] as const)("can() holds exactly the %s's actions", (role, held) => {
    const props = sectionProps({ role });

    expect(everyAction.filter((action) => props.can(action))).toEqual(held);
  });

  it('can() leaves out the actions the person is set not to hold, beside their role', () => {
    const props = sectionProps({ role: 'member', cannot: ['tags.create'] });

    expect(props.can('tags.create')).toBe(false);
    expect(everyAction.filter((action) => props.can(action))).toEqual(
      roleTable.member.filter((action) => action !== 'tags.create'),
    );
  });

  it("gives the person the role, and the document and person it's given", () => {
    const document = {
      id: 'd1',
      title: 'Invoice',
      extension: 'pdf',
      folderId: null,
      tagIds: ['t1'],
    };

    const props = sectionProps({
      document,
      person: { id: 'u1', name: 'Omar Ali', language: 'de-DE' },
      role: 'viewer',
    });

    expect(props.document).toEqual(document);
    expect(props.person).toEqual({ id: 'u1', name: 'Omar Ali', role: 'viewer', language: 'de-DE' });
  });

  it('works with nothing given: a Member looking at a PDF', () => {
    const props = sectionProps();

    expect(props.person.role).toBe('member');
    expect(props.person.language).toBe('en');
    expect(props.document.extension).toBe('pdf');
    expect(Object.keys(props.plugin)).toEqual(['name', 'version']);
  });

  it('answers each call with the answer set for it, and records the call', async () => {
    const props = sectionProps({
      calls: {
        reason: { answer: { tag: 'PDF', why: 'File type is PDF' } },
        retag: { failure: { code: 'plugin_call_failed', message: 'Tags are locked' } },
      },
    });

    await expect(props.call('reason', {})).resolves.toEqual({
      ok: true,
      answer: { tag: 'PDF', why: 'File type is PDF' },
    });
    await expect(props.call('retag', { force: true })).resolves.toEqual({
      ok: false,
      code: 'plugin_call_failed',
      message: 'Tags are locked',
    });
    expect(props.recorded.calls).toEqual([
      { name: 'reason', input: {} },
      { name: 'retag', input: { force: true } },
    ]);
  });

  it('records the input as it was when called, as the api would have received it', async () => {
    const props = sectionProps({ calls: { reason: { answer: null } } });
    const input = { page: 1 };

    await props.call('reason', input);
    input.page = 2;

    expect(props.recorded.calls).toEqual([{ name: 'reason', input: { page: 1 } }]);
  });

  it('refuses a call it was given no answer for, naming it', async () => {
    const props = sectionProps({ calls: { reason: { answer: null } } });

    await expect(props.call('retag', {})).rejects.toThrow(/retag/);
  });

  it('counts each refresh()', () => {
    const props = sectionProps();

    props.refresh();
    props.refresh();

    expect(props.recorded.refreshes).toBe(2);
  });
});
