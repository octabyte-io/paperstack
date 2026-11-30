import { describe, expect, it } from 'vitest';
import type { UploadLimits } from './upload-limits';
import { type FileFacts, refusalMessage, type UploadOutcome } from './upload-answer';
import { dropSlotLimits, emptyLine } from './upload-line';
import {
  contract,
  limit,
  lineWith,
  limits,
  MB,
  names,
  pdfs,
  saved,
  states,
  survey,
  nextUnique,
} from './testing/upload-line';

const anyFile = { maxSizeBytes: limit, allowedTypes: null };

const problem = (status: number, code: string, detail: string, extra = {}) => ({
  kind: 'answered' as const,
  status,
  body: { type: 'about:blank', title: code, status, code, detail, ...extra },
});

describe('the check before sending', () => {
  it('lets a file of an allowed type within the limit through', () => {
    expect(refusalMessage(contract, limits)).toBeUndefined();
  });

  it('refuses a file whose extension is not allowed, listing the allowed types', () => {
    expect(refusalMessage({ name: 'setup.exe', size: MB }, limits)).toBe(
      "setup.exe can't be uploaded: .exe files aren't allowed. Allowed types: PDF, JPG, PNG",
    );
  });

  it('looks only at the last extension', () => {
    expect(refusalMessage({ name: 'report.pdf.exe', size: MB }, limits)).toBe(
      "report.pdf.exe can't be uploaded: .exe files aren't allowed. Allowed types: PDF, JPG, PNG",
    );
  });

  it('ignores capitals and matches aliases', () => {
    expect(refusalMessage({ name: 'PHOTO.JPEG', size: MB }, limits)).toBeUndefined();
  });

  it('sends a file with no extension and lets the server decide', () => {
    expect(refusalMessage({ name: 'scan', size: MB }, limits)).toBeUndefined();
    expect(refusalMessage({ name: '.env', size: MB }, limits)).toBeUndefined();
    expect(refusalMessage({ name: 'scan.', size: MB }, limits)).toBeUndefined();
  });

  it('skips the type check when any file is allowed', () => {
    expect(refusalMessage({ name: 'setup.exe', size: MB }, anyFile)).toBeUndefined();
  });

  it('says how big the file is and what the limit is when it is over the limit', () => {
    expect(refusalMessage({ name: 'Site survey.pdf', size: 214 * MB }, limits)).toBe(
      'Site survey.pdf is 214 MB. The largest file you can upload is 100 MB.',
    );
  });

  it('lets a file of exactly the limit, and an empty file, through', () => {
    expect(refusalMessage({ name: 'a.pdf', size: limit }, limits)).toBeUndefined();
    expect(refusalMessage({ name: 'empty.pdf', size: 0 }, limits)).toBeUndefined();
  });

  it('refuses a file one byte over the limit', () => {
    expect(refusalMessage({ name: 'b.pdf', size: limit + 1 }, limits)).toBe(
      'b.pdf is 100 MB. The largest file you can upload is 100 MB.',
    );
  });

  it('gives only the type message when the file is too big and of the wrong type', () => {
    expect(refusalMessage({ name: 'holiday.mp4', size: 2048 * MB }, limits)).toBe(
      "holiday.mp4 can't be uploaded: .mp4 files aren't allowed. Allowed types: PDF, JPG, PNG",
    );
  });
});

/** The file `file` after it was picked alone, sent, and the upload ended with `outcome`. */
function finishedAlone(
  outcome: UploadOutcome,
  file: FileFacts = contract,
  withLimits: UploadLimits = limits,
) {
  const picked = nextUnique(emptyLine, { type: 'picked', files: [file], limits: withLimits }).line;
  return nextUnique(picked, { type: 'finished', id: '1', outcome }).line.files[0];
}

describe('a failed upload', () => {
  it('can be retried when the connection dropped', () => {
    expect(finishedAlone({ kind: 'connection-dropped' })).toEqual({
      id: '1',
      file: contract,
      state: 'failed',
      message: 'The upload stopped because the connection dropped. Nothing was saved.',
      canRetry: true,
    });
  });

  it('shows the too-large message with the limit from the answer on 413, with no Retry', () => {
    const small = { ...survey, size: 60 * MB };
    const file = finishedAlone(
      problem(413, 'file_too_large', 'The largest file you can upload is 50 MB.', {
        maxSizeBytes: 50 * MB,
      }),
      small,
    );

    expect(file).toMatchObject({
      state: 'failed',
      message: 'Site survey scans.pdf is 60 MB. The largest file you can upload is 50 MB.',
      canRetry: false,
    });
  });

  it("says what's inside isn't an allowed type on 415, with no Retry and no detected type", () => {
    const file = finishedAlone(
      problem(415, 'file_type_not_allowed', 'This type of file is not allowed.', {
        detectedType: 'application/x-msdownload',
      }),
    );

    expect(file).toMatchObject({
      state: 'failed',
      message:
        "Contract Northwind v2.pdf can't be uploaded: what's inside isn't an allowed type of file, whatever its name says. Allowed types: PDF, JPG, PNG",
      canRetry: false,
    });
  });

  it("shows the server's words on 415 when there is no allowed list to show", () => {
    const file = finishedAlone(
      problem(415, 'file_type_not_allowed', 'This type of file is not allowed.', {
        detectedType: null,
      }),
      contract,
      anyFile,
    );

    expect(file).toMatchObject({
      state: 'failed',
      message: 'This type of file is not allowed.',
      canRetry: false,
    });
  });

  it("says the folder isn't available any more when it went while the file was uploading, with no Retry", () => {
    const file = finishedAlone(
      problem(404, 'folder_not_found', 'This folder does not exist or you cannot see it.'),
      { ...contract, folder: { id: 'f1', name: 'Invoices' } },
    );

    expect(file).toMatchObject({
      state: 'failed',
      message: "The folder 'Invoices' isn't available any more, so this file wasn't saved.",
      canRetry: false,
    });
  });

  it("shows the server's own words when storage is full (507), with Retry", () => {
    const file = finishedAlone(
      problem(507, 'storage_full', 'The server is out of storage space. Nothing was saved.'),
    );

    expect(file).toMatchObject({
      state: 'failed',
      message: 'The server is out of storage space. Nothing was saved.',
      canRetry: true,
    });
  });

  it('says the role no longer allows uploading when the upload is refused with not_allowed, with no Retry', () => {
    const file = finishedAlone(problem(403, 'not_allowed', "Your role doesn't allow this."));

    expect(file).toMatchObject({
      state: 'failed',
      message: 'Your role no longer allows uploading. Nothing was saved.',
      canRetry: false,
    });
  });

  it('fails with no Retry when the kept answer is not a document, so nothing is kept twice', () => {
    const file = finishedAlone({ kind: 'answered', status: 201, body: { id: 'd1' } });

    expect(file).toEqual({
      id: '1',
      file: contract,
      state: 'failed',
      message: "The upload failed: PaperStack's server didn't answer as expected.",
      canRetry: false,
    });
  });

  it("shows any other problem's detail", () => {
    const file = finishedAlone(problem(400, 'validation_failed', 'The file name is not valid.'));

    expect(file).toMatchObject({ state: 'failed', message: 'The file name is not valid.' });
  });

  it('says the server did not answer as expected when the answer is not a problem, with Retry', () => {
    const file = finishedAlone({
      kind: 'answered',
      status: 502,
      body: { message: 'The api could not be reached.' },
    });

    expect(file).toMatchObject({
      state: 'failed',
      message: "The upload failed: PaperStack's server didn't answer as expected.",
      canRetry: true,
    });
  });
});

describe('the upload line', () => {
  it('sends 3 files of a pick at once and keeps the rest waiting in pick order', () => {
    const { line, start } = nextUnique(emptyLine, { type: 'picked', files: pdfs(5), limits });

    expect(states(line)).toEqual([
      '1.pdf sending',
      '2.pdf sending',
      '3.pdf sending',
      '4.pdf waiting',
      '5.pdf waiting',
    ]);
    expect(names(start)).toEqual(['1.pdf', '2.pdf', '3.pdf']);
  });

  it('adds a new pick to the end of the same line, each file with an id of its own', () => {
    const first = nextUnique(emptyLine, { type: 'picked', files: pdfs(4), limits }).line;
    const { line, start } = nextUnique(first, { type: 'picked', files: pdfs(2, 1), limits });

    expect(states(line)).toEqual([
      '1.pdf sending',
      '2.pdf sending',
      '3.pdf sending',
      '4.pdf waiting',
      '1.pdf waiting',
      '2.pdf waiting',
    ]);
    expect(start).toEqual([]);
    expect(new Set(line.files.map(({ id }) => id)).size).toBe(6);
  });

  it('fails files that are too large or of a type not allowed at once, with no Retry, and sends the rest', () => {
    const setup = { name: 'setup.exe', size: MB };
    const { line, start } = nextUnique(emptyLine, {
      type: 'picked',
      files: [survey, contract, setup, ...pdfs(3)],
      limits,
    });

    expect(line.files.filter(({ state }) => state === 'failed')).toEqual([
      {
        id: '1',
        file: survey,
        state: 'failed',
        message: 'Site survey scans.pdf is 214 MB. The largest file you can upload is 100 MB.',
        canRetry: false,
      },
      {
        id: '3',
        file: setup,
        state: 'failed',
        message:
          "setup.exe can't be uploaded: .exe files aren't allowed. Allowed types: PDF, JPG, PNG",
        canRetry: false,
      },
    ]);
    expect(names(start)).toEqual([contract.name, '1.pdf', '2.pdf']);
  });

  it('queues nothing from a pick of more than 100 files and says so with the count', () => {
    const first = nextUnique(emptyLine, { type: 'picked', files: pdfs(2), limits }).line;
    const { line, start } = nextUnique(first, { type: 'picked', files: pdfs(140), limits });

    expect(states(line)).toEqual(['1.pdf sending', '2.pdf sending']);
    expect(start).toEqual([]);
    expect(line.note).toBe(
      "That's 140 files. You can drop up to 100 at once; nothing was uploaded.",
    );
  });

  it('queues nothing from a dropped folder alone and says how to drop its files instead', () => {
    const { line, start } = nextUnique(emptyLine, {
      type: 'picked',
      files: [],
      folders: 1,
      limits,
    });

    expect(line.files).toEqual([]);
    expect(start).toEqual([]);
    expect(line.note).toBe(
      "Folders can't be uploaded. Open the folder and drop the files inside it instead.",
    );
  });

  it('queues the files dropped with a folder and says the folder was skipped', () => {
    const { line, start } = nextUnique(emptyLine, {
      type: 'picked',
      files: pdfs(2),
      folders: 1,
      limits,
    });

    expect(names(start)).toEqual(['1.pdf', '2.pdf']);
    expect(line.note).toBe(
      "The folder was skipped: folders can't be uploaded. The other files are uploading.",
    );
  });

  it('says how many folders were skipped when there were several', () => {
    const { line } = nextUnique(emptyLine, { type: 'picked', files: pdfs(1), folders: 3, limits });

    expect(line.note).toBe(
      "3 folders were skipped: folders can't be uploaded. The other files are uploading.",
    );
  });

  it('queues nothing from a drop of more than 100 files, folders or not', () => {
    const { line, start } = nextUnique(emptyLine, {
      type: 'picked',
      files: pdfs(101),
      folders: 1,
      limits,
    });

    expect(line.files).toEqual([]);
    expect(start).toEqual([]);
    expect(line.note).toBe(
      "That's 101 files. You can drop up to 100 at once; nothing was uploaded.",
    );
  });

  it('counts the 100-file cap per pick, not for the whole line', () => {
    const first = nextUnique(emptyLine, { type: 'picked', files: pdfs(100), limits }).line;
    const { line } = nextUnique(first, { type: 'picked', files: pdfs(100, 101), limits });

    expect(line.files).toHaveLength(200);
    expect(line.note).toBeUndefined();
  });

  it('follows the progress of a sending file', () => {
    const picked = nextUnique(emptyLine, { type: 'picked', files: pdfs(1), limits }).line;
    const { line, start } = nextUnique(picked, { type: 'progress', id: '1', sent: 0.5 });

    expect(line.files[0]).toMatchObject({ state: 'sending', sent: 0.5 });
    expect(start).toEqual([]);
  });

  it('marks a saved file done with its document and starts the next waiting one', () => {
    const picked = nextUnique(emptyLine, { type: 'picked', files: pdfs(5), limits }).line;
    const {
      line,
      start,
      saved: document,
    } = nextUnique(picked, {
      type: 'finished',
      id: '2',
      outcome: { kind: 'answered', status: 201, body: saved },
    });

    expect(line.files[1]).toEqual({ id: '2', file: pdfs(2)[1], state: 'done', document: saved });
    expect(document).toEqual(saved);
    expect(names(start)).toEqual(['4.pdf']);
    expect(states(line)).toEqual([
      '1.pdf sending',
      '2.pdf done',
      '3.pdf sending',
      '4.pdf sending',
      '5.pdf waiting',
    ]);
  });

  it('marks a saved file done when the answer also names documents keeping the same file', () => {
    const picked = nextUnique(emptyLine, { type: 'picked', files: pdfs(1), limits }).line;
    const duplicateOf = [
      {
        documentId: 'd0',
        title: 'Contract Northwind',
        versionNumber: 1,
        isCurrentVersion: true,
        inTrash: false,
      },
    ];

    const { line } = nextUnique(picked, {
      type: 'finished',
      id: '1',
      outcome: { kind: 'answered', status: 201, body: { ...saved, duplicateOf } },
    });

    expect(line.files[0]).toMatchObject({ state: 'done', document: { id: saved.id } });
  });

  it('starts the next waiting file when one fails, and the others carry on', () => {
    const picked = nextUnique(emptyLine, { type: 'picked', files: pdfs(4), limits }).line;
    const {
      line,
      start,
      saved: document,
    } = nextUnique(picked, {
      type: 'finished',
      id: '1',
      outcome: { kind: 'connection-dropped' },
    });

    expect(document).toBeUndefined();
    expect(names(start)).toEqual(['4.pdf']);
    expect(states(line)).toEqual([
      '1.pdf failed',
      '2.pdf sending',
      '3.pdf sending',
      '4.pdf sending',
    ]);
  });

  it('ignores progress and answers for files that are not sending', () => {
    const picked = nextUnique(emptyLine, { type: 'picked', files: pdfs(4), limits }).line;
    const late = [
      nextUnique(picked, { type: 'progress', id: '4', sent: 0.9 }),
      nextUnique(picked, { type: 'progress', id: '9', sent: 0.9 }),
      nextUnique(picked, {
        type: 'finished',
        id: '9',
        outcome: { kind: 'answered', status: 201, body: saved },
      }),
    ];

    for (const change of late) {
      expect(change.line).toEqual(picked);
      expect(change.start).toEqual([]);
      expect(change.saved).toBeUndefined();
    }
  });
});

describe('the drop slot', () => {
  it('says how many files a drop may hold and how big each may be, from the real limits', () => {
    expect(dropSlotLimits(limits)).toBe('up to 100 at once, 100 MB each');
    expect(dropSlotLimits({ ...limits, maxSizeBytes: 25 * MB })).toBe(
      'up to 100 at once, 25 MB each',
    );
  });
});

describe('closing the panel', () => {
  it('empties the line when the panel is closed, and keeps ids unique afterwards', () => {
    const closed = nextUnique(lineWith(2, { done: ['1', '2'] }), { type: 'closed' });

    expect(closed.line.files).toEqual([]);
    expect(closed.line.note).toBeUndefined();
    const again = nextUnique(closed.line, { type: 'picked', files: pdfs(1), limits });
    expect(again.line.files[0]?.id).toBe('3');
  });
});
