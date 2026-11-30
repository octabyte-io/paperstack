import { describe, expect, it } from 'vitest';
import {
  bulkAction,
  documentAccessAt,
  folderLevels,
  levelIn,
  levelNotice,
  mayMoveDocument,
  reaches,
} from './levels';

describe('the level order', () => {
  it('goes View < Download < Upload < Edit < Delete < Manage access', () => {
    expect(folderLevels).toEqual(['view', 'download', 'upload', 'edit', 'delete', 'manage']);
  });

  it('lets a level do what it names and everything before it, never what comes after', () => {
    expect(reaches('edit', 'edit')).toBe(true);
    expect(reaches('edit', 'view')).toBe(true);
    expect(reaches('edit', 'upload')).toBe(true);
    expect(reaches('edit', 'delete')).toBe(false);
    expect(reaches('view', 'download')).toBe(false);
    expect(reaches('manage', 'delete')).toBe(true);
  });
});

describe("the person's level in a place", () => {
  const folders = [
    { id: 'clients', level: 'view' as const },
    { id: 'finance', level: 'edit' as const },
  ];

  it("reads a folder's own level", () => {
    expect(levelIn(folders, 'finance', 'delete')).toBe('edit');
  });

  it('uses the top level at the top, and for a folder not in the list', () => {
    expect(levelIn(folders, null, 'upload')).toBe('upload');
    expect(levelIn(folders, undefined, 'upload')).toBe('upload');
    expect(levelIn(folders, 'gone', 'upload')).toBe('upload');
  });
});

describe('the level notice on a folder page', () => {
  const member = { download: true, upload: true, edit: true, delete: true };
  const viewer = { download: true, upload: false, edit: false, delete: false };

  it('names everything a View level takes away from a Member', () => {
    expect(levelNotice(member, 'view', 'Clients')).toBe(
      "You can view in Clients. You can't download, upload, edit or delete here. Ask someone who manages this folder for more.",
    );
  });

  it('names only what is left out, in the words of the level', () => {
    expect(levelNotice(member, 'upload', 'Clients')).toBe(
      "You can upload in Clients. You can't edit or delete here. Ask someone who manages this folder for more.",
    );
    expect(levelNotice(member, 'edit', 'Clients')).toBe(
      "You can edit in Clients. You can't delete here. Ask someone who manages this folder for more.",
    );
  });

  it('shows nothing for a Member at Delete or Manage access', () => {
    expect(levelNotice(member, 'delete', 'Clients')).toBeUndefined();
    expect(levelNotice(member, 'manage', 'Clients')).toBeUndefined();
  });

  it('tells a Viewer at View only about downloading, which their role allows', () => {
    expect(levelNotice(viewer, 'view', 'Clients')).toBe(
      "You can view in Clients. You can't download here. Ask someone who manages this folder for more.",
    );
  });

  it('shows nothing to a Viewer at Download or above: only the role stops them', () => {
    expect(levelNotice(viewer, 'download', 'Clients')).toBeUndefined();
    expect(levelNotice(viewer, 'edit', 'Clients')).toBeUndefined();
  });
});

describe('what a document allows the signed-in person', () => {
  const member = {
    canEdit: true,
    canDownload: true,
    canCreateTags: true,
    canDelete: true,
    seesEverything: false,
  };

  it('keeps everything the role allows at Delete or Manage access', () => {
    expect(documentAccessAt(member, 'delete')).toEqual(member);
    expect(documentAccessAt(member, 'manage')).toEqual(member);
  });

  it('takes away what the level does not reach, keeping new tags with the role', () => {
    expect(documentAccessAt(member, 'view')).toEqual({
      ...member,
      canDownload: false,
      canEdit: false,
      canDelete: false,
    });
    expect(documentAccessAt(member, 'edit')).toEqual({ ...member, canDelete: false });
  });

  it('never gives more than the role: a Viewer at Manage access still only downloads', () => {
    const viewerAccess = { ...member, canEdit: false, canCreateTags: false, canDelete: false };
    expect(documentAccessAt(viewerAccess, 'manage')).toEqual(viewerAccess);
  });
});

describe('a bulk action on the selected documents', () => {
  it('is enabled when every selected document allows it', () => {
    expect(bulkAction(['edit', 'delete', 'manage'], 'edit')).toEqual({ shows: 'enabled' });
  });

  it('is disabled with a count note when only some allow it', () => {
    expect(bulkAction(['view', 'edit', 'upload', 'delete'], 'edit')).toEqual({
      shows: 'disabled',
      note: "You can't edit 2 of the selected documents",
    });
    expect(bulkAction(['delete', 'edit'], 'delete', 'move')).toEqual({
      shows: 'disabled',
      note: "You can't move 1 of the selected documents",
    });
  });

  it('is hidden when none allows it, or nothing is selected', () => {
    expect(bulkAction(['view', 'download'], 'edit')).toEqual({ shows: 'hidden' });
    expect(bulkAction([], 'edit')).toEqual({ shows: 'hidden' });
  });
});

describe('moving a document', () => {
  it('needs the role to edit and Delete in its folder', () => {
    expect(mayMoveDocument(true, 'delete')).toBe(true);
    expect(mayMoveDocument(true, 'manage')).toBe(true);
    expect(mayMoveDocument(true, 'edit')).toBe(false);
    expect(mayMoveDocument(false, 'manage')).toBe(false);
  });
});
