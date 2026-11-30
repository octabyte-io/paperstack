import { describe, expect, it } from 'vitest';
import type { DefaultLevel, FolderLevel, MembershipRole } from '../database/schema/index.js';
import { type LevelFolder, levelsOf } from './levels.js';

// Names stand in for ids: "Clients" sits at the top, "Clients/Acme" inside it, and so on. People are
// memberships: Ali and Sara are named on some folders, Tom on none.

/** A folder `path` ("Clients/Acme") naming `named` (membership -> level). */
const folder = (path: string, named: Record<string, FolderLevel> = {}): LevelFolder => {
  const cut = path.lastIndexOf('/');
  return {
    id: path,
    parentId: cut === -1 ? null : path.slice(0, cut),
    levels: new Map(Object.entries(named)),
  };
};

const tree = [
  folder('Clients', { ali: 'view', sara: 'manage' }),
  folder('Clients/Acme'),
  folder('Clients/Acme/2026', { ali: 'edit' }),
  folder('Contracts', { ali: 'download' }),
  folder('Sales'),
];

/** The level `membershipId` with `role` gets in `path` (`top` for the top), the default being `defaultLevel`. */
function levelIn(
  path: string,
  membershipId: string,
  role: MembershipRole = 'member',
  defaultLevel: DefaultLevel = 'delete',
) {
  const levels = levelsOf(tree, { membershipId, role }, defaultLevel);
  return path === 'top' ? levels.top : levels.folders.get(path);
}

describe('the level a person has in a folder', () => {
  it.each([
    ['the folder naming them sets it, lower than the default', 'Clients', 'ali', 'view'],
    ['the folder naming them sets it, higher than the default', 'Clients', 'sara', 'manage'],
    ['a folder inside follows the closest folder naming them', 'Clients/Acme', 'ali', 'view'],
    ['a closer folder naming them wins over one above, higher', 'Clients/Acme/2026', 'ali', 'edit'],
    ['a closer folder naming them wins, with a different level', 'Contracts', 'ali', 'download'],
    ['nobody naming them gives the default level', 'Sales', 'ali', 'delete'],
    ['someone named nowhere gets the default everywhere', 'Clients/Acme', 'tom', 'delete'],
    ['the top always gets the default level', 'top', 'ali', 'delete'],
  ] as const)('%s', (_, path, who, level) => {
    expect(levelIn(path, who)).toBe(level);
  });

  it('follows the default level where nobody names them, and at the top', () => {
    expect([
      levelIn('Sales', 'ali', 'member', 'view'),
      levelIn('top', 'tom', 'member', 'upload'),
    ]).toEqual(['view', 'upload']);
    expect(levelIn('Clients', 'ali', 'member', 'view')).toBe('view');
    expect(levelIn('Clients/Acme/2026', 'ali', 'member', 'download')).toBe('edit');
  });

  it.each([
    [
      'a Viewer named higher is capped at Download',
      'Clients/Acme/2026',
      'ali',
      'viewer',
      'download',
    ],
    ['a Viewer named lower keeps the lower level', 'Clients', 'ali', 'viewer', 'view'],
    ['a Viewer at the default Delete gets Download', 'Sales', 'tom', 'viewer', 'download'],
    ['a Viewer at the top is capped too', 'top', 'tom', 'viewer', 'download'],
    ['a saved Manage access is kept for a Member', 'Clients', 'sara', 'member', 'manage'],
    ['a saved Manage access above a Viewer is capped', 'Clients', 'sara', 'viewer', 'download'],
  ] as const)('the role caps it: %s', (_, path, who, role, level) => {
    expect(levelIn(path, who, role)).toBe(level);
  });

  it.each(['owner', 'admin'] as const)(
    'a %s holds Manage access everywhere, whatever is stored',
    (role) => {
      const levels = levelsOf(tree, { membershipId: 'ali', role }, 'view');

      expect([levels.top, ...levels.folders.values()]).toEqual(Array(6).fill('manage'));
    },
  );

  it('treats a folder whose parent is missing as at the top', () => {
    const levels = levelsOf(
      [folder('Gone/Kept')],
      { membershipId: 'ali', role: 'member' },
      'upload',
    );

    expect(levels.folders.get('Gone/Kept')).toBe('upload');
  });
});
