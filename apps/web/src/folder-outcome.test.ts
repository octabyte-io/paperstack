import { describe, expect, it } from 'vitest';
import {
  folderNameProblem,
  movedFolderOutcome,
  newFolderOutcome,
  newFolderPlace,
  renamedFolderOutcome,
} from './folder-outcome';

const invoices = {
  id: '0190a1b2-c3d4-7e5f-8a9b-000000000001',
  parentId: null,
  name: 'Invoices',
  limited: false,
  documentCount: 0,
  level: 'delete',
  createdAt: '2026-10-13T09:00:00.000Z',
  updatedAt: '2026-10-13T09:00:00.000Z',
};

describe('the name typed for a new folder', () => {
  it('is fine with letters, spaces inside and up to 255 characters', () => {
    expect(folderNameProblem('Invoices 2026')).toBeUndefined();
    expect(folderNameProblem(`  ${'a'.repeat(255)}  `)).toBeUndefined();
    expect(folderNameProblem('😀'.repeat(255))).toBeUndefined();
  });

  it('may not be empty or only spaces', () => {
    expect(folderNameProblem('')).toBe("Folder name can't be empty.");
    expect(folderNameProblem('   ')).toBe("Folder name can't be empty.");
  });

  it('may not be longer than 255 characters', () => {
    expect(folderNameProblem('a'.repeat(256))).toBe('Folder name can be at most 255 characters.');
  });

  it('may not hold a / or control characters', () => {
    expect(folderNameProblem('2026/Q1')).toBe("Folder name can't contain / or control characters.");
    expect(folderNameProblem('Tab\there')).toBe(
      "Folder name can't contain / or control characters.",
    );
  });
});

describe('the answer to making a folder', () => {
  it('is the folder as made (201)', () => {
    expect(newFolderOutcome(201, invoices)).toEqual({ kind: 'saved', folder: invoices });
  });

  it("says a taken name in the api's words", () => {
    const outcome = newFolderOutcome(409, {
      code: 'folder_name_taken',
      detail: "A folder named 'Invoices' already exists here.",
      folder: invoices,
    });

    expect(outcome).toEqual({
      kind: 'refused',
      message: "A folder named 'Invoices' already exists here.",
    });
  });

  it('says a folder can be at most 20 levels deep', () => {
    const outcome = newFolderOutcome(409, {
      code: 'folder_too_deep',
      detail: 'Folders can be at most 20 levels deep.',
    });

    expect(outcome).toEqual({ kind: 'refused', message: 'Folders can be at most 20 levels deep.' });
  });

  it("says what is wrong with the name in the api's words", () => {
    const outcome = newFolderOutcome(400, {
      code: 'validation_failed',
      detail: 'One field needs fixing.',
      errors: [{ field: 'name', message: "Folder name can't be empty." }],
    });

    expect(outcome).toEqual({ kind: 'refused', message: "Folder name can't be empty." });
  });

  it('says the folder it was going in is gone, and that the folders need loading again', () => {
    const outcome = newFolderOutcome(404, {
      code: 'folder_not_found',
      detail: 'This folder does not exist or you cannot see it.',
    });

    expect(outcome).toEqual({
      kind: 'refused',
      message: "This folder isn't available any more.",
      reload: true,
    });
  });

  it("says the person's role doesn't allow it", () => {
    const outcome = newFolderOutcome(403, { code: 'not_allowed', detail: 'Not allowed.' });

    expect(outcome).toEqual({ kind: 'refused', message: "Your role doesn't allow this." });
  });

  it("says the person's level in the folder doesn't allow it", () => {
    const outcome = renamedFolderOutcome(403, { code: 'level_too_low', detail: 'Level.' });

    expect(outcome).toEqual({
      kind: 'refused',
      message: "Your level in this folder doesn't allow this.",
    });
  });

  it('says the server had a problem for anything else, or no answer', () => {
    const trouble = {
      kind: 'refused',
      message: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
    };

    expect(newFolderOutcome(500, { code: 'internal', detail: 'Oops' })).toEqual(trouble);
    expect(newFolderOutcome(0, undefined)).toEqual(trouble);
    expect(newFolderOutcome(201, { id: 'x' })).toEqual(trouble);
  });
});

describe('the answer to renaming a folder', () => {
  it('is the folder as renamed (200)', () => {
    expect(renamedFolderOutcome(200, invoices)).toEqual({ kind: 'saved', folder: invoices });
  });

  it("says a taken name in the api's words", () => {
    const outcome = renamedFolderOutcome(409, {
      code: 'folder_name_taken',
      detail: "A folder named 'Invoices' already exists here.",
      folder: invoices,
    });

    expect(outcome).toEqual({
      kind: 'refused',
      message: "A folder named 'Invoices' already exists here.",
    });
  });

  it('says the folder is gone, and that the folders need loading again', () => {
    const outcome = renamedFolderOutcome(404, {
      code: 'folder_not_found',
      detail: 'This folder does not exist or you cannot see it.',
    });

    expect(outcome).toEqual({
      kind: 'refused',
      message: "This folder isn't available any more.",
      reload: true,
    });
  });

  it('says the server had a problem for a 201 or no answer', () => {
    const trouble = {
      kind: 'refused',
      message: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
    };

    expect(renamedFolderOutcome(201, invoices)).toEqual(trouble);
    expect(renamedFolderOutcome(0, undefined)).toEqual(trouble);
  });
});

describe('the answer to moving a folder', () => {
  it('is the folder as moved (200)', () => {
    const moved = { ...invoices, parentId: '0190a1b2-c3d4-7e5f-8a9b-000000000002' };

    expect(movedFolderOutcome(200, moved)).toEqual({ kind: 'saved', folder: moved });
  });

  it.each([
    'folder_inside_itself',
    'folder_too_deep',
    'folder_name_taken',
    'more_people_would_see',
  ])("says %s in the api's words", (code) => {
    const detail = "A folder can't go inside itself or one of its own folders.";

    expect(movedFolderOutcome(409, { status: 409, code, title: 'Conflict', detail })).toEqual({
      kind: 'refused',
      message: detail,
    });
  });

  it('says the folder or the place picked is gone, and that the folders need loading again', () => {
    expect(
      movedFolderOutcome(404, {
        status: 404,
        code: 'folder_not_found',
        title: 'Not Found',
        detail: 'No such folder.',
      }),
    ).toEqual({
      kind: 'refused',
      message: "This folder isn't available any more.",
      reload: true,
    });
  });
});

describe('where a new folder goes', () => {
  it('says the folder it goes in, or the top of Documents', () => {
    expect(newFolderPlace(invoices)).toBe('In Invoices');
    expect(newFolderPlace(undefined)).toBe('At the top of Documents');
  });
});
