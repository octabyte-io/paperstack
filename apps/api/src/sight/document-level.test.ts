import { describe, expect, it } from 'vitest';
import type { FolderLevel, MembershipRole } from '../database/schema/index.js';
import type { SightDocument } from './document-level.js';
import { hiddenFolders } from './hidden-folders.js';
import { levelsOf } from './levels.js';
import { Sight } from './sight.js';

// Names stand in for ids. "Contracts" sits at the top, open, naming Sara at Edit and Lena at View;
// "HR" is limited to Sara. Ali is in the organization but named nowhere; the Default level is
// Delete. A document's `people` are the levels it names memberships with.

/** The folders, each naming `named` (membership -> level), "HR" limited. */
function folders(named: { contracts?: Record<string, FolderLevel> } = {}) {
  const contracts = named.contracts ?? { sara: 'edit', lena: 'view' };
  return [
    { id: 'Contracts', parentId: null, limited: false, levels: contracts },
    { id: 'HR', parentId: null, limited: true, levels: { sara: 'delete' } },
  ].map((folder) => ({
    ...folder,
    people: Object.keys(folder.levels),
    levels: new Map(Object.entries(folder.levels) as [string, FolderLevel][]),
  }));
}

/** The sight of `membershipId` with `role` over `tree`, as SightService works it out. */
function sightOf(membershipId: string, role: MembershipRole = 'member', tree = folders()): Sight {
  if (role === 'owner' || role === 'admin') return Sight.everything();
  const person = { membershipId, role };
  return Sight.hiding(membershipId, hiddenFolders(tree, person), levelsOf(tree, person, 'delete'));
}

/** A document in `folderId` (`null` at the top), limited to `people` when given. */
function document(
  folderId: string | null,
  people?: Record<string, FolderLevel>,
): (membershipId: string) => SightDocument {
  return (membershipId) => ({
    folderId,
    limited: people !== undefined,
    ownLevel: people?.[membershipId] ?? null,
  });
}

/** `membershipId`'s level on `made` (undefined: they can't see it). */
const levelOn = (
  made: (membershipId: string) => SightDocument,
  membershipId: string,
  role: MembershipRole = 'member',
  tree = folders(),
) => sightOf(membershipId, role, tree).levelOn(made(membershipId));

describe("a person's level on a document", () => {
  it.each([
    ['a document that follows its folder gives the folder level', 'Contracts', 'sara', 'edit'],
    ['a document that follows its folder gives Lena her lower level', 'Contracts', 'lena', 'view'],
    [
      'a document that follows its folder gives Ali the Default level',
      'Contracts',
      'ali',
      'delete',
    ],
    ['a document at the top gives the Default level', null, 'ali', 'delete'],
  ] as const)('%s', (_, folderId, who, level) => {
    expect(levelOn(document(folderId), who)).toBe(level);
  });

  it('shows a limited document only to the people it names', () => {
    const salary = document('Contracts', { sara: 'edit' });

    expect([levelOn(salary, 'sara'), levelOn(salary, 'ali'), levelOn(salary, 'lena')]).toEqual([
      'edit',
      undefined,
      undefined,
    ]);
  });

  it.each([
    ['the document lowers the folder level', { sara: 'view' }, 'sara', 'view'],
    ['the folder level caps a higher document level', { lena: 'delete' }, 'lena', 'view'],
    ['the Default level caps a document at the top', { ali: 'manage' }, 'ali', 'delete'],
  ] as const)('gives the lowest of folder and document: %s', (_, people, who, level) => {
    const folderId = who === 'ali' ? null : 'Contracts';

    expect(levelOn(document(folderId, people), who)).toBe(level);
  });

  it('lets the role cap it too: a Viewer named at Edit gets Download', () => {
    expect(levelOn(document('Contracts', { sara: 'edit' }), 'sara', 'viewer')).toBe('download');
  });

  it.each(['owner', 'admin'] as const)(
    'gives a %s Manage access on a limited document naming nobody',
    (role) => {
      expect(levelOn(document('HR', {}), 'ada', role)).toBe('manage');
    },
  );

  it('gives the uploader nothing special: a document not naming them hides from them', () => {
    // Who uploaded a document is not part of its rule: only the names on it count.
    expect(levelOn(document('Contracts', { sara: 'view' }), 'ali')).toBeUndefined();
  });

  it('hides a document in a folder the person can no longer see, even while it names them', () => {
    expect(levelOn(document('HR', { ali: 'edit' }), 'ali')).toBeUndefined();
  });

  it('caps the document level live by a lowered folder level, and restores it once raised', () => {
    const salary = document('Contracts', { sara: 'edit' });
    const lowered = folders({ contracts: { sara: 'view' } });
    const raised = folders({ contracts: { sara: 'manage' } });

    expect([
      levelOn(salary, 'sara', 'member', lowered),
      levelOn(salary, 'sara', 'member', raised),
    ]).toEqual(['view', 'edit']);
  });

  it('refuses a level below the one needed, and a document the person cannot see as missing', () => {
    const sara = sightOf('sara');

    expect(() => {
      sara.requireOn(document('Contracts', { sara: 'view' })('sara'), 'edit');
    }).toThrow("Your level in this folder doesn't allow this.");
    expect(() => {
      sightOf('ali').requireOn(document('Contracts', { sara: 'view' })('ali'), 'view');
    }).toThrow('This document does not exist or you cannot see it.');
  });
});
