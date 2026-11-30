import { describe, expect, it } from 'vitest';
import { folderActionsFor } from './folder-actions';

const newInside = () => undefined;
const rename = () => undefined;
const move = () => undefined;
const remove = () => undefined;
const every = { newInside, rename, move, remove };
const admin = { manage: true, delete: true };
const member = { manage: true, delete: false };
const viewer = { manage: false, delete: false };
const atManage = { inside: 'manage', parent: 'manage' } as const;
const atDelete = { inside: 'delete', parent: 'delete' } as const;

describe("what a folder's ⋯ menu offers", () => {
  it('offers everything to an Admin or Owner', () => {
    expect(folderActionsFor(admin, atManage, every)).toEqual(every);
  });

  it('offers a Member New folder inside, Rename and Move to…, but no Delete', () => {
    expect(folderActionsFor(member, atDelete, every)).toEqual({ newInside, rename, move });
  });

  it('offers a Viewer no menu at all', () => {
    expect(folderActionsFor(viewer, atDelete, every)).toBeUndefined();
  });

  it('leaves out what the place has no use for, such as New folder beside the title', () => {
    expect(folderActionsFor(admin, atManage, { rename, remove })).toEqual({ rename, remove });
    expect(folderActionsFor(viewer, atDelete, { rename, remove })).toBeUndefined();
  });
});

describe("what a folder's ⋯ menu offers when the level allows less than the role", () => {
  it('offers no menu at all in a View-only folder', () => {
    expect(folderActionsFor(admin, { inside: 'view', parent: 'view' }, every)).toBeUndefined();
    expect(folderActionsFor(member, { inside: 'upload', parent: 'upload' }, every)).toBeUndefined();
  });

  it('offers New folder inside with Edit in the folder, Rename with Edit where it sits', () => {
    expect(folderActionsFor(member, { inside: 'edit', parent: 'view' }, every)).toEqual({
      newInside,
    });
    expect(folderActionsFor(member, { inside: 'view', parent: 'edit' }, every)).toEqual({
      rename,
    });
  });

  it('offers Move to… and Delete only with Delete in the folder', () => {
    expect(folderActionsFor(admin, { inside: 'edit', parent: 'edit' }, every)).toEqual({
      newInside,
      rename,
    });
    expect(folderActionsFor(admin, { inside: 'delete', parent: 'view' }, every)).toEqual({
      newInside,
      move,
      remove,
    });
  });

  it('still needs the role: Delete in the folder never lets a Member delete it', () => {
    expect(folderActionsFor(member, atManage, { remove })).toBeUndefined();
  });
});

describe("Export… in a folder's ⋯ menu", () => {
  const exportFolder = () => undefined;

  it('offers Export… to anyone who can see the folder, even a Viewer in a View-only folder', () => {
    expect(
      folderActionsFor(viewer, { inside: 'view', parent: 'view' }, { ...every, exportFolder }),
    ).toEqual({ exportFolder });
  });

  it('keeps Export… after Move to… and before Delete', () => {
    const actions = folderActionsFor(admin, atManage, { ...every, exportFolder });

    expect(Object.keys(actions ?? {})).toEqual([
      'newInside',
      'rename',
      'move',
      'exportFolder',
      'remove',
    ]);
  });
});
