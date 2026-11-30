import { describe, expect, it } from 'vitest';
import { kept, limits, MB, saved } from './testing/upload-line';
import type { DuplicateMatch } from './upload-answer';
import {
  canUpload,
  closedUpload,
  withSavedMessage,
  nextVersionUpload,
  type VersionUpload,
  type VersionUploadChange,
  type VersionUploadEvent,
} from './version-upload';

const scan = { name: 'Lease scan.png', size: 2 * MB };
const other = { name: 'Lease final.png', size: MB };
type Scan = typeof scan;

/** Version 2 of document d1 is the current one; the check names it, an older one or others. */
const current = { ...kept, documentId: 'd1', title: 'Lease', versionNumber: 2 };
const older = { ...current, versionNumber: 1, isCurrentVersion: false };
const invoice = { ...kept, documentId: 'invoice', title: 'Invoice' };

const opened = { type: 'opened', documentId: 'd1', limits } as const;
const typed = (note: string) => ({ type: 'noted', note }) as const;
const picked = (file: Scan = scan) => ({ type: 'picked', file }) as const;
const checked = (duplicateOf?: readonly DuplicateMatch[], file: Scan = scan) =>
  ({ type: 'checked', file, duplicateOf }) as const;
const upload = { type: 'uploaded' } as const;
const anyway = { type: 'uploadedAnyway' } as const;
const restore = { type: 'restoreChosen' } as const;
const uploadAnyway = { action: 'uploadAnyway', label: 'Upload anyway' };
const cancel = { action: 'cancel', label: 'Cancel' };
const v3 = { ...saved, versionNumber: 3 };
const savedAs = (body: object) =>
  ({ type: 'finished', outcome: { kind: 'answered', status: 201, body } }) as const;

/** The pop-up after `events`, one after the other, from closed, with what the last one asked. */
function run(...events: VersionUploadEvent<Scan>[]): VersionUploadChange<Scan> {
  return events.reduce(
    (change: VersionUploadChange<Scan>, event) => nextVersionUpload(change.upload, event),
    { upload: closedUpload },
  );
}

const after = (...events: VersionUploadEvent<Scan>[]): VersionUpload<Scan> => run(...events).upload;

describe('checking the picked file', () => {
  it('asks for the check as soon as a file is picked, before the note is typed', () => {
    const change = run(opened, picked());
    expect(change.check).toEqual(scan);
    expect(change.upload).toMatchObject({ state: 'choosing', checking: true });
  });

  it('never checks a file whose type or size is refused', () => {
    expect(run(opened, picked({ name: 'notes.exe', size: MB })).check).toBeUndefined();
  });

  it('lets the file be uploaded once the check names no match', () => {
    expect(canUpload(after(opened, picked(), checked([])))).toBe(true);
  });

  it('keeps the check and its warning while the note is typed', () => {
    expect(after(opened, picked(), checked([older]), typed('Signed'))).toMatchObject({
      note: 'Signed',
      warning: { olderVersion: 1 },
    });
    expect(after(opened, picked(), typed('Signed'))).toMatchObject({ checking: true });
  });

  it('ignores the answer about a file picked before the one now shown', () => {
    const now = after(opened, picked(), picked(other));
    expect(nextVersionUpload(now, checked([current])).upload).toEqual(now);
  });
});

describe('Upload while the check still runs', () => {
  it('waits for the check, then sends when it names no match', () => {
    const waiting = run(opened, typed('Signed'), picked(), upload);
    expect(waiting.send).toBeUndefined();
    expect(waiting.upload).toMatchObject({ state: 'choosing', waiting: true });

    const change = nextVersionUpload(waiting.upload, checked([]));
    expect(change.send).toEqual({ documentId: 'd1', file: scan, note: 'Signed' });
  });

  it('shows the warning instead of sending when the check finds a match', () => {
    const change = run(opened, picked(), upload, checked([invoice]));
    expect(change.send).toBeUndefined();
    expect(change.upload).toMatchObject({
      state: 'choosing',
      warning: { buttons: [uploadAnyway, cancel] },
    });
    expect(change.upload).not.toHaveProperty('waiting');
  });

  it('sends when the check could not run', () => {
    expect(run(opened, picked(), upload, checked(undefined)).send).toEqual({
      documentId: 'd1',
      file: scan,
      note: '',
    });
  });
});

describe('the warning', () => {
  it('stops the same file as the current version: Upload stays off, with no Upload anyway', () => {
    const warned = after(opened, picked(), checked([current]));
    expect(warned).toMatchObject({ warning: { buttons: [{ action: 'chooseAnother' }, cancel] } });
    expect(canUpload(warned)).toBe(false);
    expect(nextVersionUpload(warned, anyway).send).toBeUndefined();
    expect(nextVersionUpload(warned, restore)).toEqual({ upload: warned });
  });

  it('restores the older version on Restore vN, closing the pop-up without sending the file', () => {
    const change = run(opened, typed('Signed copy'), picked(), checked([older]), restore);
    expect(change).toEqual({ upload: closedUpload, restore: { documentId: 'd1', number: 1 } });
  });

  it('offers no Restore for a match on another document', () => {
    const warned = after(opened, picked(), checked([invoice]));
    expect(nextVersionUpload(warned, restore)).toEqual({ upload: warned });
  });

  it('uploads the same file as an older version anyway, as a plain version keeping the note', () => {
    const change = run(opened, typed('Signed copy'), picked(), checked([older]), anyway);
    expect(change.send).toEqual({ documentId: 'd1', file: scan, note: 'Signed copy' });
  });

  it('uploads a match on another document anyway, and says nothing of the reply match after', () => {
    const change = run(
      opened,
      picked(),
      checked([invoice]),
      anyway,
      savedAs({ ...v3, duplicateOf: [invoice] }),
    );
    expect(change.uploaded).toEqual({
      document: { ...v3, duplicateOf: [invoice] },
      toast: 'Version 3 uploaded',
    });
  });

  it('takes the file away on Cancel, keeping the note, ready for another file', () => {
    const cancelled = after(opened, typed('Signed'), picked(), checked([invoice]), {
      type: 'warningCancelled',
    });
    expect(cancelled).toEqual({ state: 'choosing', documentId: 'd1', limits, note: 'Signed' });
  });

  it('goes away when another file is picked', () => {
    const change = run(opened, picked(), checked([current]), picked(other));
    expect(change.check).toEqual(other);
    expect(change.upload).not.toHaveProperty('warning');
  });
});

describe('handing the upload to the upload panel', () => {
  it('tells the upload panel it was uploaded anyway, so the reply match is not shown again', () => {
    const sending = after(opened, picked(), checked([older]), anyway);
    expect(nextVersionUpload(sending, { type: 'closed' }).handOver).toMatchObject({
      anyway: true,
    });
  });
});

describe('when the check could not run', () => {
  it('saves the version and names the reply match in the saved message', () => {
    const change = run(
      opened,
      picked(),
      checked(undefined),
      upload,
      savedAs({ ...v3, duplicateOf: [older] }),
    );
    expect(change.uploaded).toMatchObject({
      toast: 'Saved as v3.',
      sameFile: ['Same file as ', { text: 'v1', href: '/?document=d1' }, '.'],
    });
  });

  it('shows the plain saved message when the reply names no match', () => {
    const change = run(
      opened,
      picked(),
      checked(undefined),
      upload,
      savedAs({ ...v3, duplicateOf: [] }),
    );
    expect(change.uploaded).toMatchObject({ toast: 'Version 3 uploaded' });
    expect(change.uploaded).not.toHaveProperty('sameFile');
  });
});

describe('a version the upload panel finished, after its pop-up closed', () => {
  it('names the reply match in the saved message, as the pop-up would', () => {
    expect(withSavedMessage({ document: v3, duplicateOf: [older] })).toEqual({
      document: v3,
      toast: 'Saved as v3.',
      sameFile: ['Same file as ', { text: 'v1', href: '/?document=d1' }, '.'],
    });
    expect(withSavedMessage({ document: v3, duplicateOf: [] })).toEqual({
      document: v3,
      toast: 'Version 3 uploaded',
    });
  });
});
