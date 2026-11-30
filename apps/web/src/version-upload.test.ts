import { describe, expect, it } from 'vitest';
import { limits, MB, saved, tooMany } from './testing/upload-line';
import {
  canUpload,
  closedUpload,
  noteCounter,
  nextVersionUpload,
  type VersionUpload,
  type VersionUploadEvent,
} from './version-upload';

const scan = { name: 'Lease scan.png', size: 2 * MB };
const opened = { type: 'opened', documentId: 'd1', limits } as const;

/**
 * The pop-up after `events`, one after the other, from closed, where each file it checks is found
 * to be no Duplicate at once.
 */
function after(...events: VersionUploadEvent<typeof scan>[]): VersionUpload<typeof scan> {
  return events.reduce((upload: VersionUpload<typeof scan>, event) => {
    const { upload: next, check } = nextVersionUpload(upload, event);
    if (!check) return next;
    return nextVersionUpload(next, { type: 'checked', file: check, duplicateOf: [] }).upload;
  }, closedUpload);
}

const typed = (note: string) => ({ type: 'noted', note }) as const;
const picked = (file = scan) => ({ type: 'picked', file }) as const;
const upload = { type: 'uploaded' } as const;
const dropped = { type: 'finished', outcome: { kind: 'connection-dropped' } } as const;
const answered = (status: number, body?: unknown) =>
  ({ type: 'finished', outcome: { kind: 'answered', status, body } }) as const;

describe('picking a file and typing the Change note', () => {
  it('keeps the note typed before picking the file', () => {
    expect(after(opened, typed('Signed copy'), picked())).toMatchObject({
      file: scan,
      note: 'Signed copy',
    });
  });

  it('keeps the file picked before typing the note', () => {
    expect(after(opened, picked(), typed('Signed copy'))).toMatchObject({
      file: scan,
      note: 'Signed copy',
    });
  });

  it('keeps the Upload button off until a file is picked', () => {
    expect(canUpload(after(opened, typed('Signed copy')))).toBe(false);
    expect(canUpload(after(opened, typed('Signed copy'), picked()))).toBe(true);
  });

  it('sends nothing when Upload is pressed with no file picked', () => {
    const change = nextVersionUpload(after(opened), upload);
    expect(change.send).toBeUndefined();
    expect(change.upload.state).toBe('choosing');
  });

  it('keeps the note on one line: line breaks pasted in become spaces', () => {
    expect(after(opened, typed('Signed\ncopy\r\n\tfinal'))).toMatchObject({
      note: 'Signed copy final',
    });
  });

  it('shows no counter on a short note', () => {
    expect(noteCounter('Signed copy')).toBeUndefined();
  });

  it('shows a counter as the note nears 255 characters', () => {
    expect(noteCounter('a'.repeat(230))).toEqual({ text: '230 / 255', over: false });
    expect(noteCounter('a'.repeat(255))).toEqual({ text: '255 / 255', over: false });
  });

  it('counts an emoji as one character, as the api does', () => {
    expect(noteCounter('🙂'.repeat(240))?.text).toBe('240 / 255');
  });

  it('turns the counter red and the Upload button off past 255 characters', () => {
    const long = after(opened, picked(), typed('a'.repeat(256)));
    expect(noteCounter('a'.repeat(256))).toEqual({ text: '256 / 255', over: true });
    expect(canUpload(long)).toBe(false);
  });

  it('counts the note without the spaces around it', () => {
    expect(canUpload(after(opened, picked(), typed(` ${'a'.repeat(255)} `)))).toBe(true);
  });

  it('refuses a file whose extension is not allowed, with the Upload button off', () => {
    const notes = { name: 'notes.exe', size: MB };
    const refused = after(opened, picked(notes));
    expect(refused).toMatchObject({ file: notes });
    expect(refused.state === 'choosing' && refused.problem).toMatch(/\.exe files aren't allowed/);
    expect(canUpload(refused)).toBe(false);
  });

  it('refuses a file over the size limit, with the Upload button off', () => {
    const huge = { name: 'Lease scan.png', size: 200 * MB };
    expect(canUpload(after(opened, picked(huge)))).toBe(false);
  });

  it('takes a better file after a refused one', () => {
    expect(canUpload(after(opened, picked({ name: 'notes.exe', size: MB }), picked()))).toBe(true);
  });
});

describe('sending', () => {
  it('sends the file with the note, trimmed, to the document', () => {
    const change = nextVersionUpload(after(opened, typed('  Signed copy '), picked()), upload);
    expect(change.send).toEqual({ documentId: 'd1', file: scan, note: 'Signed copy' });
    expect(change.upload).toMatchObject({ state: 'sending', sent: 0 });
  });

  it('shows how much is sent', () => {
    expect(after(opened, picked(), upload, { type: 'progress', sent: 0.4 })).toMatchObject({
      state: 'sending',
      sent: 0.4,
    });
  });

  it('stops sending on Cancel, keeping the file and note to upload again', () => {
    const change = nextVersionUpload(after(opened, typed('Signed copy'), picked(), upload), {
      type: 'cancelled',
    });
    expect(change.stop).toBe(true);
    expect(change.upload).toMatchObject({ state: 'choosing', file: scan, note: 'Signed copy' });
    expect(canUpload(change.upload)).toBe(true);
  });

  it('ignores the answer to a cancelled upload', () => {
    const cancelled = after(opened, picked(), upload, { type: 'cancelled' });
    expect(nextVersionUpload(cancelled, answered(201, saved)).upload).toEqual(cancelled);
  });

  it('hands the upload under way to the upload panel on closing, without stopping it', () => {
    const sending = after(opened, typed(' Signed copy '), picked(), upload, {
      type: 'progress',
      sent: 0.4,
    });
    const change = nextVersionUpload(sending, { type: 'closed' });
    expect(change).toEqual({
      upload: closedUpload,
      handOver: { documentId: 'd1', file: scan, note: 'Signed copy', sent: 0.4, limits },
    });
  });
});

describe('when it fails', () => {
  it('offers Retry when the connection dropped', () => {
    expect(after(opened, picked(), upload, dropped)).toMatchObject({
      state: 'failed',
      message: 'The upload stopped because the connection dropped. Nothing was saved.',
      canRetry: true,
    });
  });

  it('resends the same file and the same note on Retry', () => {
    const failed = after(opened, typed('Signed copy'), picked(), upload, dropped);
    const change = nextVersionUpload(failed, { type: 'retried' });
    expect(change.send).toEqual({ documentId: 'd1', file: scan, note: 'Signed copy' });
    expect(change.upload).toMatchObject({ state: 'sending', sent: 0 });
  });

  it('offers no Retry when the api refused the file for its type', () => {
    const failed = after(opened, picked(), upload, answered(415, { detail: 'No' }));
    expect(failed).toMatchObject({ state: 'failed', canRetry: false });
    expect(nextVersionUpload(failed, { type: 'retried' }).send).toBeUndefined();
  });

  it('offers no Retry when the api refused the file for its size', () => {
    const failed = after(opened, picked(), upload, answered(413, { detail: 'Too large' }));
    expect(failed).toMatchObject({
      state: 'failed',
      message: 'Lease scan.png is 2 MB. The largest file you can upload is 100 MB.',
      canRetry: false,
    });
  });

  it('says how long to wait when too many uploads were sent at once, with Retry', () => {
    const failed = after(opened, picked(), upload, {
      type: 'finished',
      outcome: tooMany('12'),
    });
    expect(failed).toMatchObject({
      state: 'failed',
      message: 'Too many requests. Try again in 12 seconds.',
      canRetry: true,
    });
  });

  it("says the document isn't available when it is gone, with no Retry", () => {
    const failed = after(
      opened,
      picked(),
      upload,
      answered(404, { code: 'document_not_found', detail: 'Document not found' }),
    );
    expect(failed).toMatchObject({
      state: 'failed',
      message: "This document isn't available",
      canRetry: false,
    });
  });

  it('goes to sign-in when the session ended', () => {
    const change = nextVersionUpload(
      after(opened, picked(), upload),
      answered(401, { code: 'not_signed_in', detail: 'Sign in again' }),
    );
    expect(change.signIn).toBe(true);
  });

  it('refreshes the page when the role no longer allows editing', () => {
    const change = nextVersionUpload(
      after(opened, picked(), upload),
      answered(403, { code: 'not_allowed', detail: 'Not allowed' }),
    );
    expect(change.refresh).toBe(true);
    expect(change.upload).toMatchObject({ state: 'failed', canRetry: false });
  });

  it("refreshes the page when the level in the document's folder no longer allows it", () => {
    const change = nextVersionUpload(
      after(opened, picked(), upload),
      answered(403, {
        code: 'level_too_low',
        detail: "Your level in this folder doesn't allow this.",
      }),
    );
    expect(change.refresh).toBe(true);
    expect(change.upload).toMatchObject({
      state: 'failed',
      message: "Your level in this folder doesn't allow this.",
      canRetry: false,
    });
  });

  it('takes another file after a failure, ready to upload', () => {
    const failed = after(opened, picked(), upload, answered(415, { detail: 'No' }));
    expect(nextVersionUpload(failed, picked()).upload).toMatchObject({ state: 'choosing' });
  });
});

describe('when it worked', () => {
  const v2 = { ...saved, fileName: 'Contract Northwind v2.png', versionNumber: 2 };

  it('closes and hands over the new version with its toast', () => {
    const change = nextVersionUpload(after(opened, picked(), upload), answered(201, v2));
    expect(change.upload).toEqual(closedUpload);
    expect(change.uploaded).toEqual({ document: v2, toast: 'Version 2 uploaded' });
  });
});

describe('closing', () => {
  it('closes a pop-up that sends nothing, forgetting the file and note', () => {
    const closed = after(opened, typed('Signed copy'), picked(), { type: 'closed' });
    expect(closed).toEqual(closedUpload);
    expect(after(opened, typed('x'), picked(), { type: 'closed' }, opened)).toMatchObject({
      note: '',
    });
  });
});
