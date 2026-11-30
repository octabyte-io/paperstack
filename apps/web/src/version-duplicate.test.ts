import { describe, expect, it } from 'vitest';
import { kept } from './testing/upload-line';
import { savedSameFile, versionWarning } from './version-duplicate';

/** The document a version is being added to, and the matches the check can name for it. */
const leaseId = 'lease';
const current = { ...kept, documentId: leaseId, title: 'Lease', versionNumber: 2 };
const older = { ...current, versionNumber: 1, isCurrentVersion: false };
const other = { ...kept, documentId: 'invoice', title: 'Invoice' };
const trashed = { ...kept, documentId: 'receipt', title: 'Receipt', inTrash: true };
const lease = { text: 'v1', href: `/?document=${leaseId}` };
const invoice = { text: 'Invoice', href: '/?document=invoice' };
const trash = { text: 'trash', href: '/trash' };
const cancel = { action: 'cancel', label: 'Cancel' };
const uploadAnyway = { action: 'uploadAnyway', label: 'Upload anyway' };
/** The buttons for a match on another document, or a trashed one: Upload anyway, then Cancel. */
const elsewhere = [uploadAnyway, cancel];

describe('the warning when adding a version', () => {
  it('says nothing when the check names no match', () => {
    expect(versionWarning([], leaseId)).toBeUndefined();
  });

  it('stops the same file as the current version, offering only another file', () => {
    expect(versionWarning([current], leaseId)).toEqual({
      parts: ['This file is the same as the current version (v2), so nothing would change.'],
      buttons: [{ action: 'chooseAnother', label: 'Choose another file', main: true }, cancel],
    });
  });

  it('names an older version of this document: Restore v1 is the main button, then Upload anyway and Cancel', () => {
    expect(versionWarning([older], leaseId)).toEqual({
      parts: ['This file is the same as v1 of this document.'],
      buttons: [{ action: 'restore', label: 'Restore v1', main: true }, uploadAnyway, cancel],
      olderVersion: 1,
    });
  });

  it('warns about another document as the upload panel does, with Upload anyway', () => {
    expect(versionWarning([other], leaseId)).toEqual({
      parts: ['This file already exists. Already kept as ', invoice, '.'],
      buttons: elsewhere,
    });
    expect(
      versionWarning([{ ...other, versionNumber: 2, isCurrentVersion: false }], leaseId),
    ).toMatchObject({ parts: ['This file already exists. Same as version 2 of ', invoice, '.'] });
  });

  it('points a trashed match at the trash, with "restore it from the trash instead"', () => {
    expect(versionWarning([trashed], leaseId)).toEqual({
      parts: [
        'This file already exists. Already kept as ',
        { text: 'Receipt', href: '/?document=receipt' },
        ', in the ',
        trash,
        ': restore it from the trash instead.',
      ],
      buttons: elsewhere,
    });
  });

  it('picks one message: the current version, then an older one, then another document, then the trash', () => {
    expect(versionWarning([trashed, other, current], leaseId)?.buttons[0]?.action).toBe(
      'chooseAnother',
    );
    expect(versionWarning([trashed, other, older], leaseId)?.olderVersion).toBe(1);
    expect(versionWarning([trashed, other], leaseId)?.parts[1]).toEqual(invoice);
  });

  it('names the first other document and how many more there are, leaving this one out', () => {
    const more = { ...other, documentId: 'memo', title: 'Memo' };
    expect(versionWarning([other, more, trashed], leaseId)?.parts).toEqual([
      'This file already exists. Already kept as ',
      invoice,
      ' and 2 more.',
    ]);
  });
});

describe('the saved message when the check could not run', () => {
  it('says nothing more when the reply names no match', () => {
    expect(savedSameFile([], leaseId)).toBeUndefined();
  });

  it('names an older version of this document as a link', () => {
    expect(savedSameFile([other, older], leaseId)).toEqual(['Same file as ', lease, '.']);
  });

  it('names another document, its version when not the newest, and the trash', () => {
    expect(savedSameFile([other], leaseId)).toEqual(['Same file as ', invoice, '.']);
    expect(
      savedSameFile([{ ...other, versionNumber: 3, isCurrentVersion: false }], leaseId),
    ).toEqual(['Same file as version 3 of ', invoice, '.']);
    expect(savedSameFile([trashed, other], leaseId)).toEqual([
      'Same file as ',
      invoice,
      ' and 1 more.',
    ]);
    expect(savedSameFile([trashed], leaseId)).toEqual([
      'Same file as ',
      { text: 'Receipt', href: '/?document=receipt' },
      ', in the ',
      trash,
      '.',
    ]);
  });
});
