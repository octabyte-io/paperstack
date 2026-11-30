import { describe, expect, it } from 'vitest';
import {
  accessStrip,
  alsoLosing,
  type FolderAccess,
  everyoneElse,
  facesShown,
  fromAboveNote,
  levelChoices,
  ownManageLoss,
  peopleToAdd,
  roleLimit,
} from './folder-access';
import type { FolderLevel } from './levels';

const person = (id: string, name: string) => ({
  user: { id, name, deactivated: false },
  level: 'delete' as const,
});
const nadia = person('nadia', 'Nadia Rahman');
const tom = person('tom', 'Tom Lee');

/** HR names Nadia; inside it Payroll and Board name Nadia and Tom, Taxes names Nadia. */
const hr: FolderAccess = {
  limited: false,
  people: [nadia],
  inner: [
    { folder: { id: 'payroll', name: 'Payroll' }, people: [nadia, tom] },
    { folder: { id: 'board', name: 'Board' }, people: [tom, nadia] },
    { folder: { id: 'taxes', name: 'Taxes' }, people: [nadia] },
  ],
  canBeNamed: [],
  defaultLevel: 'delete',
  fromAbove: [],
};
const limitedHr: FolderAccess = { ...hr, limited: true };

describe('what a change also takes away inside', () => {
  it('names every folder inside a person removed from a limited folder loses, in the order inside', () => {
    expect(alsoLosing({ kind: 'remove', user: nadia.user }, limitedHr)).toEqual([
      'Nadia Rahman will also lose access to Payroll, Board and Taxes.',
    ]);
  });

  it('takes nothing away inside when someone is removed from an open folder, which they still see', () => {
    expect(alsoLosing({ kind: 'remove', user: nadia.user }, hr)).toEqual([]);
  });

  it('names the limited documents inside a removed person loses, after the folders', () => {
    const withLease: FolderAccess = {
      ...limitedHr,
      inner: [
        ...limitedHr.inner.slice(0, 1),
        { document: { id: 'lease', title: 'Signed lease.pdf' }, people: [tom, nadia] },
      ],
    };

    expect(alsoLosing({ kind: 'remove', user: tom.user }, withLease)).toEqual([
      'Tom Lee will also lose access to Payroll and Signed lease.pdf.',
    ]);
  });

  it('names a limited document alone when it is all a removed person loses', () => {
    const leaseOnly: FolderAccess = {
      ...limitedHr,
      inner: [{ document: { id: 'lease', title: 'Signed lease.pdf' }, people: [nadia] }],
    };

    expect(alsoLosing({ kind: 'remove', user: nadia.user }, leaseOnly)).toEqual([
      'Nadia Rahman will also lose access to Signed lease.pdf.',
    ]);
  });

  it('gives one line per person that limiting takes off, leaving those on the list', () => {
    expect(alsoLosing({ kind: 'limit' }, hr)).toEqual([
      'Tom Lee will also lose access to Payroll and Board.',
    ]);
  });
});

describe('the level menu on a row', () => {
  const shown = (maxLevel: FolderLevel | undefined) =>
    levelChoices(maxLevel).map(({ label, note, reachable }) =>
      reachable ? `${label}: ${note}` : `(greyed) ${label}: ${note}`,
    );

  it('offers a Member every level, each with its note', () => {
    expect(shown('manage')).toEqual([
      'Can view: Open and preview documents.',
      'Can download: Also download the files.',
      'Can upload: Also add new documents.',
      'Can edit: Also rename, change details, upload new versions and make subfolders.',
      'Can delete: Also move documents out and send them to the trash.',
      'Can manage access: Also choose who has access and at which level.',
    ]);
  });

  it('greys out for a Viewer the levels past Can download, saying why', () => {
    expect(shown('download')).toEqual([
      'Can view: Open and preview documents.',
      'Can download: Also download the files.',
      "(greyed) Can upload: A Viewer can't go past Can download.",
      "(greyed) Can edit: A Viewer can't go past Can download.",
      "(greyed) Can delete: A Viewer can't go past Can download.",
      "(greyed) Can manage access: A Viewer can't go past Can download.",
    ]);
  });

  it('greys out nothing when the most the role allows is not known', () => {
    expect(levelChoices(undefined).every(({ reachable }) => reachable)).toBe(true);
  });

  it('notes a saved level above the role, and nothing at or below it', () => {
    expect(roleLimit('edit', 'download')).toBe('role limits to Can download');
    expect(roleLimit('download', 'download')).toBeUndefined();
    expect(roleLimit('manage', 'manage')).toBeUndefined();
    expect(roleLimit('manage', undefined)).toBeUndefined();
  });
});

describe('the people the add line offers', () => {
  const seer = (id: string, name: string, maxLevel: FolderLevel, deactivated = false) => ({
    user: { id, name, deactivated },
    maxLevel,
  });
  const clients: FolderAccess = {
    limited: false,
    people: [nadia],
    inner: [],
    canBeNamed: [
      seer('ali', 'Ali Khan', 'manage'),
      seer('ben', 'Ben Gone', 'manage', true),
      seer('nadia', 'Nadia Rahman', 'download'),
      seer('tom', 'Tom Lee', 'download'),
    ],
    defaultLevel: 'delete',
    fromAbove: [],
  };

  it('offers who can see the folder above, active and not named here yet', () => {
    expect(peopleToAdd(clients, '').map(({ user }) => user.name)).toEqual(['Ali Khan', 'Tom Lee']);
  });

  it('narrows to what is typed, any case', () => {
    expect(peopleToAdd(clients, ' TOM ').map(({ user }) => user.name)).toEqual(['Tom Lee']);
  });
});

describe('asking before a manager takes their own Manage access away', () => {
  const sara = person('sara', 'Sara Hill');
  const managed: FolderAccess = { ...limitedHr, people: [nadia, { ...sara, level: 'manage' }] };
  const me = { userId: 'sara', seesEverything: false };
  const asked = (question: string, confirm: string) => ({
    question,
    line: 'You will no longer be able to manage this folder. Only someone who manages it, the Owner or an Admin can give it back.',
    confirm,
  });

  it('asks when they lower themselves', () => {
    expect(
      ownManageLoss({ kind: 'level', user: sara.user, level: 'edit' }, managed, 'Clients', me),
    ).toEqual(asked('Stop managing “Clients”?', 'Yes, change my level'));
  });

  it('asks when they remove themselves', () => {
    expect(ownManageLoss({ kind: 'remove', user: sara.user }, managed, 'Clients', me)).toEqual(
      asked('Stop managing “Clients”?', 'Yes, remove me'),
    );
  });

  it('asks when they limit the folder without being named on it', () => {
    const open = { ...hr, people: [nadia] };

    expect(ownManageLoss({ kind: 'limit' }, open, 'Clients', me)).toEqual(
      asked('Stop managing “Clients”?', 'Yes, limit it'),
    );
    expect(ownManageLoss({ kind: 'limit' }, { ...open, people: [sara] }, 'Clients', me)).toBe(
      undefined,
    );
  });

  it('does not ask when they remove themselves and the closest folder above naming them gives Manage access', () => {
    const clients = { id: 'clients', name: 'Clients' };
    const above = (level: 'manage' | 'delete'): FolderAccess => ({
      ...managed,
      people: [nadia, { ...sara, level: 'manage', above: { level, folder: clients } }],
    });

    expect(ownManageLoss({ kind: 'remove', user: sara.user }, above('manage'), 'Acme', me)).toBe(
      undefined,
    );
    expect(ownManageLoss({ kind: 'remove', user: sara.user }, above('delete'), 'Acme', me)).toEqual(
      asked('Stop managing “Acme”?', 'Yes, remove me'),
    );
    expect(
      ownManageLoss({ kind: 'level', user: sara.user, level: 'edit' }, above('manage'), 'Acme', me),
    ).toEqual(asked('Stop managing “Acme”?', 'Yes, change my level'));
  });

  it('never asks for changes to other people, or to keep Manage access', () => {
    expect(ownManageLoss({ kind: 'remove', user: nadia.user }, managed, 'Clients', me)).toBe(
      undefined,
    );
    expect(
      ownManageLoss({ kind: 'level', user: sara.user, level: 'manage' }, managed, 'Clients', me),
    ).toBe(undefined);
  });

  it('never asks the Owner or an Admin', () => {
    const admin = { userId: 'sara', seesEverything: true };

    expect(ownManageLoss({ kind: 'remove', user: sara.user }, managed, 'Clients', admin)).toBe(
      undefined,
    );
    expect(ownManageLoss({ kind: 'limit' }, hr, 'Clients', admin)).toBe(undefined);
  });
});

describe('what everyone else gets, and levels from above', () => {
  it('words the Default level on an open folder', () => {
    expect(everyoneElse({ ...hr, defaultLevel: 'upload' })).toBe(
      'Everyone else: Can upload · default level',
    );
  });

  it('says nothing about everyone else on a limited folder', () => {
    expect(everyoneElse(limitedHr)).toBe(undefined);
  });

  it('says the level from above and the folder it comes from', () => {
    const ali = { ...person('ali', 'Ali Khan'), level: 'view' as const };

    expect(fromAboveNote({ ...ali, folder: { id: 'clients', name: 'Clients' } })).toBe(
      'Can view · from Clients',
    );
  });
});

describe('the access strip on a limited folder', () => {
  const limitedTo = (...people: FolderAccess['people']): FolderAccess => ({
    limited: true,
    people,
    inner: [],
    canBeNamed: [],
    defaultLevel: 'delete',
    fromAbove: [],
  });
  const named = (count: number) =>
    Array.from({ length: count }, (_, at) => person(`p${String(at)}`, `Person ${String(at)}`));

  it('counts the people with access, plus the Owner and Admins, in a sentence and a short line', () => {
    const strip = accessStrip(limitedTo(...named(5)), 'HR');

    expect(strip.sentence).toBe('Only 5 people can see HR, plus the Owner and Admins');
    expect(strip.short).toBe('5 people + Owner and Admins');
  });

  it('says "1 person" for one', () => {
    const strip = accessStrip(limitedTo(nadia), 'HR');

    expect(strip.sentence).toBe('Only 1 person can see HR, plus the Owner and Admins');
    expect(strip.short).toBe('1 person + Owner and Admins');
  });

  it('reads "only the Owner and Admins" for a folder that names nobody', () => {
    const strip = accessStrip(limitedTo(), 'HR');

    expect(strip.sentence).toBe('Only the Owner and Admins can see HR');
    expect(strip.short).toBe('Only Owner and Admins');
    expect(strip.faces).toEqual([]);
  });

  it("leaves out deactivated people, who can't sign in to see it", () => {
    const omar = {
      user: { id: 'omar', name: 'Omar Old', deactivated: true },
      level: 'delete' as const,
    };
    const strip = accessStrip(limitedTo(nadia, omar), 'HR');

    expect(strip.short).toBe('1 person + Owner and Admins');
    expect(strip.faces).toEqual([nadia.user]);
  });

  it('puts the faces in the order of the list', () => {
    expect(accessStrip(limitedTo(tom, nadia), 'HR').faces).toEqual([tom.user, nadia.user]);
  });
});

describe('how many faces fit', () => {
  it('shows them all when they fit, with nothing more', () => {
    expect(facesShown(['a', 'b', 'c'], 3)).toEqual({ shown: ['a', 'b', 'c'], more: 0 });
  });

  it('shows the first ones and counts the rest', () => {
    expect(facesShown(['a', 'b', 'c', 'd', 'e'], 3)).toEqual({ shown: ['a', 'b', 'c'], more: 2 });
  });
});
