import { describe, expect, it } from 'vitest';
import { hiddenFolders, type SightFolder } from './hidden-folders.js';

// Names stand in for ids: "HR" sits at the top, "HR/Payroll" inside it, and so on. People are
// memberships: Sara and Tom work in HR, Nadia in Payroll, Ali is outside.

/** A folder `path` ("HR/Payroll"), limited to `people` when given, open otherwise. */
const folder = (path: string, people?: string[]): SightFolder => {
  const cut = path.lastIndexOf('/');
  return {
    id: path,
    parentId: cut === -1 ? null : path.slice(0, cut),
    limited: people !== undefined,
    people: people ?? [],
  };
};

/** An open folder `path` that still names `people` (rows an open folder may keep). */
const openNaming = (path: string, people: string[]): SightFolder => ({
  ...folder(path),
  people,
});

const member = (membershipId: string) => ({ membershipId, role: 'member' as const });

describe('the folders hidden from a person', () => {
  it.each([
    ['nothing when no folder is limited', [folder('HR'), folder('HR/Payroll')], 'ali', []],
    [
      'a limited folder that does not name them, with every folder inside it (following the parent)',
      [folder('HR', ['sara']), folder('HR/Payroll'), folder('HR/Payroll/2026'), folder('Sales')],
      'ali',
      ['HR', 'HR/Payroll', 'HR/Payroll/2026'],
    ],
    [
      'nothing of a limited folder that names them, nor of the folders following it',
      [folder('HR', ['sara']), folder('HR/Payroll')],
      'sara',
      [],
    ],
    [
      'a limited folder inside that narrows past them (layered narrowing)',
      [folder('HR', ['sara', 'nadia']), folder('HR/Payroll', ['nadia']), folder('HR/Payroll/2026')],
      'sara',
      ['HR/Payroll', 'HR/Payroll/2026'],
    ],
    [
      'an inner folder naming them when a limited folder above does not (each layer only narrows)',
      [folder('HR', ['sara']), folder('HR/Payroll', ['ali'])],
      'ali',
      ['HR', 'HR/Payroll'],
    ],
    [
      'a limited folder whose list was emptied, which stays limited',
      [folder('HR', []), folder('HR/Payroll')],
      'sara',
      ['HR', 'HR/Payroll'],
    ],
    [
      'nothing of a folder naming a deactivated person, for those it names beside them',
      [folder('HR', ['tom', 'sara'])],
      'sara',
      [],
    ],
    [
      'nothing of a folder naming them while they are deactivated, so reactivating restores it',
      [folder('HR', ['tom'])],
      'tom',
      [],
    ],
    [
      'only the limited folder inside an open folder that names people',
      [openNaming('Sales', ['tom']), folder('Sales/Leads', ['tom'])],
      'ali',
      ['Sales/Leads'],
    ],
  ])('are %s', (_, folders, person, hidden) => {
    expect([...hiddenFolders(folders, member(person))].sort()).toEqual(hidden);
  });

  it.each(['owner', 'admin'] as const)('are none for the %s, who sees everything', (role) => {
    const folders = [folder('HR', ['sara']), folder('HR/Payroll', [])];

    expect([...hiddenFolders(folders, { membershipId: 'ann', role })]).toEqual([]);
  });

  it('are those of a Viewer the same way as of a Member', () => {
    const folders = [folder('HR', ['sara']), folder('Board', ['vic'])];

    expect([...hiddenFolders(folders, { membershipId: 'vic', role: 'viewer' })]).toEqual(['HR']);
  });

  it('follow a parent listed after the folder inside it', () => {
    const folders = [folder('HR/Payroll'), folder('HR', ['sara'])];

    expect([...hiddenFolders(folders, member('ali'))].sort()).toEqual(['HR', 'HR/Payroll']);
  });
});
