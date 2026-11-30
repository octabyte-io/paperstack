import { describe, expect, it } from 'vitest';
import { deletedFolderOutcome, deleteFolderQuestion, placeAfterDelete } from './folder-delete';
import { folderTree } from './folder-tree';

const folder = (id: string, name: string, parentId: string | null, documentCount = 0) => ({
  id,
  parentId,
  name,
  limited: false,
  documentCount,
  level: 'delete' as const,
  createdAt: '2026-10-12T09:00:00.000Z',
  updatedAt: '2026-10-12T09:00:00.000Z',
});

/** The question asked before deleting folder `id` of `folders`, as one line. */
function asked(folders: Parameters<typeof folderTree>[0], id: string): string {
  const node = folderTree(folders).find(id);
  if (!node) throw new Error(`No folder ${id}`);
  const { question, consequence } = deleteFolderQuestion(node);
  return consequence === undefined ? question : `${question} ${consequence}`;
}

describe('the question before deleting a folder', () => {
  it('counts the subfolders and documents at any depth', () => {
    const folders = [
      folder('taxes', 'Taxes', null, 25),
      folder('2025', '2025', 'taxes', 10),
      folder('receipts', 'Receipts', '2025', 5),
      folder('other', 'Other', null, 7),
    ];

    expect(asked(folders, 'taxes')).toBe(
      "Delete folder 'Taxes'? Its 2 subfolders are deleted too, and its 40 documents move to the trash.",
    );
  });

  it('counts only what the folder list shows the person, never a folder hidden from them', () => {
    // As Ali sees it: "Sales/Deals" is limited to others, so the folder list leaves it out.
    const folders = [folder('sales', 'Sales', null, 3), folder('2026', '2026', 'sales', 2)];

    expect(asked(folders, 'sales')).toBe(
      "Delete folder 'Sales'? Its 1 subfolder is deleted too, and its 5 documents move to the trash.",
    );
  });

  it('asks just the question for an empty folder', () => {
    expect(asked([folder('taxes', 'Taxes', null)], 'taxes')).toBe("Delete folder 'Taxes'?");
  });

  it('names only the subfolders when no document is inside', () => {
    const folders = [folder('taxes', 'Taxes', null), folder('2025', '2025', 'taxes')];

    expect(asked(folders, 'taxes')).toBe("Delete folder 'Taxes'? Its 1 subfolder is deleted too.");
  });

  it('names only the documents when there is no subfolder', () => {
    expect(asked([folder('taxes', 'Taxes', null, 1)], 'taxes')).toBe(
      "Delete folder 'Taxes'? Its 1 document moves to the trash.",
    );
  });
});

describe('where the page goes after deleting a folder', () => {
  const tree = folderTree([
    folder('taxes', 'Taxes', null),
    folder('2025', '2025', 'taxes'),
    folder('receipts', 'Receipts', '2025'),
    folder('other', 'Other', null),
  ]);
  const node = (id: string) => {
    const found = tree.find(id);
    if (!found) throw new Error(`No folder ${id}`);
    return found;
  };

  it("goes to the deleted open folder's parent", () => {
    expect(placeAfterDelete(node('2025'), '2025')).toBe('/folders/taxes');
  });

  it('goes to the top when the deleted open folder was at the top', () => {
    expect(placeAfterDelete(node('taxes'), 'taxes')).toBe('/');
  });

  it("goes to the deleted folder's parent when the open folder was inside it", () => {
    expect(placeAfterDelete(node('2025'), 'receipts')).toBe('/folders/taxes');
  });

  it('stays put when the open folder is elsewhere, or the page is at the top', () => {
    expect(placeAfterDelete(node('2025'), 'other')).toBeUndefined();
    expect(placeAfterDelete(node('2025'), 'taxes')).toBeUndefined();
    expect(placeAfterDelete(node('2025'), undefined)).toBeUndefined();
  });
});

describe('the answer to deleting a folder', () => {
  it('is done on 204', () => {
    expect(deletedFolderOutcome(204, undefined)).toEqual({ kind: 'deleted' });
  });

  it('says the folder is already gone, and that the folders need loading again', () => {
    const outcome = deletedFolderOutcome(404, {
      code: 'folder_not_found',
      detail: 'This folder does not exist or you cannot see it.',
    });

    expect(outcome).toEqual({
      kind: 'refused',
      message: 'This folder no longer exists. It may have been deleted.',
      reload: true,
    });
  });

  it("says the person's role doesn't allow it", () => {
    expect(deletedFolderOutcome(403, { code: 'not_allowed', detail: 'Not allowed.' })).toEqual({
      kind: 'refused',
      message: "Your role doesn't allow this.",
    });
  });

  it("says the person's level doesn't allow it", () => {
    expect(deletedFolderOutcome(403, { code: 'level_too_low', detail: 'Level.' })).toEqual({
      kind: 'refused',
      message: "Your level in this folder doesn't allow this.",
    });
  });

  it("says the folder holds things the person doesn't have access to, as the api words it", () => {
    const detail = "You can't delete this folder because it holds things you don't have access to.";

    expect(deletedFolderOutcome(409, { code: 'folder_holds_hidden', detail })).toEqual({
      kind: 'refused',
      message: detail,
    });
  });

  it('says the server had a problem for anything else, or no answer', () => {
    const trouble = {
      kind: 'refused',
      message: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
    };

    expect(deletedFolderOutcome(500, { code: 'internal', detail: 'Oops' })).toEqual(trouble);
    expect(deletedFolderOutcome(0, undefined)).toEqual(trouble);
  });
});
