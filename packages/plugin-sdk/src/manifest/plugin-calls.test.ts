import { describe, expect, it } from 'vitest';

import { checkManifest } from './index.js';

const autoTag = {
  name: 'auto-tag',
  version: '1.0.0',
  displayName: 'Auto-tag',
  paperstack: '^0.9.0',
  scopes: ['tags:write'],
  events: [],
};

/** The problems `checkManifest` finds in a manifest with these `calls`. */
function problemsOf(calls: unknown): readonly string[] {
  const answer = checkManifest({ ...autoTag, calls });
  return answer.ok ? [] : answer.problems;
}

describe('the manifest’s calls', () => {
  it('takes calls, a read one needing documents.view and a change one documents.edit when left out', () => {
    expect(
      checkManifest({
        ...autoTag,
        calls: [
          { key: 'reason', label: 'Why it was tagged', kind: 'read' },
          { key: 'retag', label: 'Re-tag', kind: 'change' },
        ],
      }),
    ).toEqual({
      ok: true,
      warnings: [],
      manifest: {
        ...autoTag,
        calls: [
          {
            key: 'reason',
            label: 'Why it was tagged',
            kind: 'read',
            where: 'document',
            needs: 'documents.view',
          },
          {
            key: 'retag',
            label: 'Re-tag',
            kind: 'change',
            where: 'document',
            needs: 'documents.edit',
          },
        ],
      },
    });
  });

  it('keeps the action a call names', () => {
    const calls = [
      { key: 'reason', label: 'Why', kind: 'read', needs: 'documents.view' },
      { key: 'clean', label: 'Clean up tags', kind: 'change', needs: 'tags.manage' },
    ];

    expect(checkManifest({ ...autoTag, calls })).toEqual({
      ok: true,
      warnings: [],
      manifest: { ...autoTag, calls: calls.map((call) => ({ ...call, where: 'document' })) },
    });
  });

  it('fills in plugins.manage for a settings call, the one action it may name', () => {
    expect(
      checkManifest({
        ...autoTag,
        calls: [
          { key: 'rules', label: 'Rules', kind: 'read', where: 'settings' },
          {
            key: 'clear-history',
            label: 'Clear history',
            kind: 'change',
            where: 'settings',
            needs: 'plugins.manage',
          },
        ],
      }),
    ).toEqual({
      ok: true,
      warnings: [],
      manifest: {
        ...autoTag,
        calls: [
          {
            key: 'rules',
            label: 'Rules',
            kind: 'read',
            where: 'settings',
            needs: 'plugins.manage',
          },
          {
            key: 'clear-history',
            label: 'Clear history',
            kind: 'change',
            where: 'settings',
            needs: 'plugins.manage',
          },
        ],
      },
    });
  });

  it('refuses a settings call naming any other action', () => {
    expect(
      problemsOf([
        { key: 'rules', label: 'Rules', kind: 'read', where: 'settings', needs: 'documents.view' },
        { key: 'clear', label: 'Clear', kind: 'change', where: 'settings', needs: 'tags.manage' },
        { key: 'peek', label: 'Peek', kind: 'read', needs: 'plugins.manage' },
      ]),
    ).toEqual([
      'Call `rules`: a settings call needs plugins.manage, so "needs" may only name that',
      'Call `clear`: a settings call needs plugins.manage, so "needs" may only name that',
      'Call `peek`: a read call needs documents.view, so "needs" may only name that',
    ]);
  });

  it('refuses a call key used twice', () => {
    expect(
      problemsOf([
        { key: 'retag', label: 'Re-tag', kind: 'change' },
        { key: 'retag', label: 'Again', kind: 'read' },
      ]),
    ).toEqual(['Call `retag`: "key" is used by an earlier call']);
  });

  it('wants keys as job keys are', () => {
    expect(problemsOf([{ key: 'Re_tag', label: 'Re-tag', kind: 'change' }])).toEqual([
      'Call `Re_tag`: "key" must be 1 to 40 lowercase letters, digits and single dashes, starting with a letter',
    ]);
  });

  it('refuses a label over 40 characters, or none', () => {
    expect(
      problemsOf([
        { key: 'retag', label: 'a'.repeat(41), kind: 'change' },
        { key: 'reason', kind: 'read' },
      ]),
    ).toEqual([
      'Call `retag`: "label" must be 1 to 40 characters',
      'Call `reason`: "label" is missing',
    ]);
  });

  it('refuses an unknown kind, an unknown action, and a read call needing more than documents.view', () => {
    expect(
      problemsOf([
        { key: 'retag', label: 'Re-tag', kind: 'write' },
        { key: 'clean', label: 'Clean', kind: 'change', needs: 'tags.destroy' },
        { key: 'reason', label: 'Why', kind: 'read', needs: 'documents.edit' },
      ]),
    ).toEqual([
      'Call `retag`: "kind" must be "read" or "change"',
      'Call `clean`: "needs" must be one PaperStack action, such as documents.edit',
      'Call `reason`: a read call needs documents.view, so "needs" may only name that',
    ]);
  });

  it('refuses an unknown property and a list that is no list', () => {
    expect(problemsOf([{ key: 'retag', label: 'Re-tag', kind: 'change', icon: 'tag' }])).toEqual([
      'Call `retag`: "icon" is not a property of a call',
    ]);
    expect(problemsOf({ retag: 'Re-tag' })).toEqual(['"calls" must be a list of calls']);
  });
});
