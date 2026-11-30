import { describe, expect, it } from 'vitest';
import {
  fingerprintOf,
  kept,
  lineWith,
  limits,
  MB,
  names,
  pdfs,
  saved,
  states,
  survey,
} from './testing/upload-line';
import { countIn, emptyLine, type LineEvent, nextLine, type UploadLine } from './upload-line';
import {
  closesByItself,
  duplicateWarning,
  duplicateWarningOf,
  duplicatesHeader,
  inPanelOrder,
  panelActions,
  panelSummary,
  statusText,
} from './upload-panel-view';

/** Runs `events` one after another from `line`, returning the last change. */
function after(line: UploadLine, ...events: LineEvent[]) {
  let change = { line, start: [] } as ReturnType<typeof nextLine>;
  for (const event of events) change = nextLine(change.line, event);
  return change;
}

/** `pdfs(count)` picked, with file 1's fingerprint worked out: the api is asked about it. */
const pickedAndFingerprinted = (count: number) =>
  after(
    emptyLine,
    { type: 'picked', files: pdfs(count), limits },
    { type: 'fingerprinted', id: '1', sha256: fingerprintOf('1') },
  ).line;

/** `pdfs(count)` picked, where file 1 is a Duplicate of `kept`. */
const withDuplicate = (count: number) =>
  after(pickedAndFingerprinted(count), { type: 'checked', id: '1', duplicateOf: [kept] }).line;

describe('the Duplicate check when a file gets its turn', () => {
  it('works out the fingerprint of the first 3 files, sending none of them yet', () => {
    const {
      line,
      start,
      fingerprint = [],
    } = nextLine(emptyLine, {
      type: 'picked',
      files: pdfs(4),
      limits,
    });

    expect(states(line)).toEqual([
      '1.pdf checking',
      '2.pdf checking',
      '3.pdf checking',
      '4.pdf waiting',
    ]);
    expect(names(fingerprint)).toEqual(['1.pdf', '2.pdf', '3.pdf']);
    expect(start).toEqual([]);
  });

  it('asks the api about the fingerprint once it is worked out', () => {
    const { check } = after(
      emptyLine,
      { type: 'picked', files: pdfs(1), limits },
      { type: 'fingerprinted', id: '1', sha256: fingerprintOf('1') },
    );

    expect(check).toEqual([{ id: '1', sha256: fingerprintOf('1') }]);
  });

  it('sends the file when the api finds no match', () => {
    const { line, start } = after(pickedAndFingerprinted(1), {
      type: 'checked',
      id: '1',
      duplicateOf: [],
    });

    expect(states(line)).toEqual(['1.pdf sending']);
    expect(names(start)).toEqual(['1.pdf']);
  });
});

describe('a Duplicate', () => {
  it('waits for an answer at the top, out of the line, and the next waiting file starts', () => {
    const {
      line,
      start,
      fingerprint = [],
    } = after(pickedAndFingerprinted(4), {
      type: 'checked',
      id: '1',
      duplicateOf: [kept],
    });

    expect(states(line)).toEqual([
      '1.pdf duplicate',
      '2.pdf checking',
      '3.pdf checking',
      '4.pdf checking',
    ]);
    expect(line.files[0]).toMatchObject({ matches: [kept] });
    expect(names(fingerprint)).toEqual(['4.pdf']);
    expect(start).toEqual([]);
  });

  it('moves to the top of the upload panel', () => {
    const { line } = after(
      emptyLine,
      { type: 'picked', files: pdfs(3), limits },
      { type: 'fingerprinted', id: '2', sha256: fingerprintOf('2') },
      { type: 'checked', id: '2', duplicateOf: [kept] },
    );

    expect(names(inPanelOrder(line))).toEqual(['2.pdf', '1.pdf', '3.pdf']);
  });

  it('is never sent when skipped, and stays struck through until Clear finished', () => {
    const skipped = after(withDuplicate(1), { type: 'skipped', id: '1' });

    expect(states(skipped.line)).toEqual(['1.pdf skipped']);
    expect(skipped.start).toEqual([]);
    expect(after(skipped.line, { type: 'clearedFinished' }).line.files).toEqual([]);
  });

  it('is sent with no new check when uploaded anyway', () => {
    const { line, start, fingerprint } = after(withDuplicate(1), {
      type: 'uploadedAnyway',
      id: '1',
    });

    expect(states(line)).toEqual(['1.pdf sending']);
    expect(names(start)).toEqual(['1.pdf']);
    expect(fingerprint).toBeUndefined();
  });

  it('still shows a refusal of its content after Upload anyway', () => {
    const { line } = after(
      withDuplicate(1),
      { type: 'uploadedAnyway', id: '1' },
      {
        type: 'finished',
        id: '1',
        outcome: {
          kind: 'answered',
          status: 415,
          body: { code: 'file_type_not_allowed', detail: 'Not allowed.' },
        },
      },
    );

    expect(line.files[0]).toMatchObject({
      state: 'failed',
      message:
        "1.pdf can't be uploaded: what's inside isn't an allowed type of file, whatever its name says. Allowed types: PDF, JPG, PNG",
    });
  });
});

describe('refusals win over the Duplicate check', () => {
  it('never fingerprints or checks a file that is too large or of a type not allowed', () => {
    const { line, fingerprint = [] } = nextLine(emptyLine, {
      type: 'picked',
      files: [survey, { name: 'setup.exe', size: MB }, ...pdfs(1)],
      limits,
    });

    expect(states(line)).toEqual([
      'Site survey scans.pdf failed',
      'setup.exe failed',
      '1.pdf checking',
    ]);
    expect(names(fingerprint)).toEqual(['1.pdf']);
  });
});

describe("when the check can't run", () => {
  it('sends the file when its fingerprint could not be worked out', () => {
    const { line, start, check } = after(
      emptyLine,
      { type: 'picked', files: pdfs(1), limits },
      { type: 'fingerprinted', id: '1', sha256: undefined },
    );

    expect(states(line)).toEqual(['1.pdf sending']);
    expect(names(start)).toEqual(['1.pdf']);
    expect(check).toBeUndefined();
  });

  it('sends the file when the check request failed', () => {
    const { line, start } = after(pickedAndFingerprinted(1), {
      type: 'checked',
      id: '1',
      duplicateOf: undefined,
    });

    expect(states(line)).toEqual(['1.pdf sending']);
    expect(names(start)).toEqual(['1.pdf']);
  });
});

describe("a Duplicate's warning", () => {
  const link = { text: 'Office lease', href: `/?document=${kept.documentId}` };

  it('names the document already kept, as a link', () => {
    expect(duplicateWarning([kept])).toEqual([
      'This file already exists. Already kept as ',
      link,
      '.',
    ]);
  });

  it('names the version when the match is not the current one', () => {
    expect(duplicateWarning([{ ...kept, versionNumber: 2, isCurrentVersion: false }])).toEqual([
      'This file already exists. Same as version 2 of ',
      link,
      '.',
    ]);
  });

  it('points at the trash, with a link, when the match is there', () => {
    expect(duplicateWarning([{ ...kept, inTrash: true }])).toEqual([
      'This file already exists. Already kept as ',
      link,
      ', in the ',
      { text: 'trash', href: '/trash' },
      ': restore it from the trash instead.',
    ]);
  });

  it('names the first match and how many more there are', () => {
    const others = [2, 3].map((n) => ({ ...kept, documentId: `other-${String(n)}` }));

    expect(duplicateWarning([kept, ...others])).toEqual([
      'This file already exists. Already kept as ',
      link,
      ' and 2 more.',
    ]);
  });
});

describe('two identical files in the same batch', () => {
  const invoice = { name: 'invoice.pdf', size: MB };
  const twin = { name: 'invoice (1).pdf', size: MB };
  const same = fingerprintOf('a');
  const warning = 'Same file as invoice.pdf in this upload.';

  /** invoice.pdf, its twin and two others picked; invoice.pdf found unique and sending. */
  const firstSending = () =>
    after(
      emptyLine,
      { type: 'picked', files: [invoice, twin, ...pdfs(2, 3)], limits },
      { type: 'fingerprinted', id: '1', sha256: same },
      { type: 'checked', id: '1', duplicateOf: [] },
    ).line;

  /** The twin's fingerprint is worked out: the same as invoice.pdf's. */
  const twinFingerprinted = (line: UploadLine) =>
    after(line, { type: 'fingerprinted', id: '2', sha256: same });

  /** The warning of `line`'s file `at`, which must be a Duplicate waiting for an answer. */
  const warningAt = (line: UploadLine, at: number) => {
    const file = line.files[at];
    if (file?.state !== 'duplicate') throw new Error(`File ${String(at)} is no Duplicate`);
    return { status: statusText(file), parts: duplicateWarningOf(file) };
  };

  it('makes the later one a Duplicate while the first is still sending, with no api check', () => {
    const { line, check, fingerprint = [] } = twinFingerprinted(firstSending());

    expect(states(line)).toEqual([
      'invoice.pdf sending',
      'invoice (1).pdf duplicate',
      '3.pdf checking',
      '4.pdf checking',
    ]);
    expect(check).toBeUndefined();
    expect(names(fingerprint)).toEqual(['4.pdf']);
    expect(warningAt(line, 1)).toEqual({ status: warning, parts: [warning] });
  });

  it('keeps the later one waiting for an answer when the first fails', () => {
    const { line } = after(twinFingerprinted(firstSending()).line, {
      type: 'finished',
      id: '1',
      outcome: { kind: 'connection-dropped' },
    });

    expect(states(line).slice(0, 2)).toEqual(['invoice.pdf failed', 'invoice (1).pdf duplicate']);
  });

  it('keeps the later one waiting for an answer when the first is cancelled', () => {
    const { line } = after(twinFingerprinted(firstSending()).line, { type: 'cancelled', id: '1' });

    expect(states(line)[0]).toBe('invoice (1).pdf duplicate');
    expect(warningAt(line, 0).parts).toEqual([warning]);
  });

  it('is answered like any other Duplicate: skipped, or sent with no check when uploaded anyway', () => {
    const waiting = twinFingerprinted(firstSending()).line;

    const skipped = after(waiting, { type: 'skipped', id: '2' }).line;
    expect(states(skipped)[1]).toBe('invoice (1).pdf skipped');
    expect(skipped.files[1]).toMatchObject({ sameAs: 'invoice.pdf' });

    const sent = after(waiting, { type: 'uploadedAnyway', id: '2' });
    expect(states(sent.line)).toContain('invoice (1).pdf waiting');
    expect(sent.check).toBeUndefined();
  });

  it('counts as a Duplicate and moves to the top of the panel', () => {
    const { line } = twinFingerprinted(firstSending());

    expect(countIn(line, 'duplicate')).toBe(1);
    expect(duplicatesHeader(line)?.text).toBe('1 file already exists');
    expect(names(inPanelOrder(line))[0]).toBe('invoice (1).pdf');
  });

  it('is answered by Skip all and Upload all anyway', () => {
    const waiting = twinFingerprinted(firstSending()).line;

    const skipped = after(waiting, { type: 'skippedAllDuplicates' }).line;
    expect(states(skipped)[1]).toBe('invoice (1).pdf skipped');

    const sent = after(waiting, { type: 'uploadedAllAnyway' }).line;
    expect(states(sent)).toContain('invoice (1).pdf waiting');
  });

  it('never compares a refused file', () => {
    const { line, check } = after(
      emptyLine,
      { type: 'picked', files: [{ name: 'invoice.exe', size: MB }, invoice], limits },
      { type: 'fingerprinted', id: '2', sha256: same },
    );

    expect(states(line)).toEqual(['invoice.exe failed', 'invoice.pdf checking']);
    expect(check).toEqual([{ id: '2', sha256: same }]);
  });

  it('asks the api about a file of a later drop that matches a finished one of an earlier drop', () => {
    const { line, check } = after(
      emptyLine,
      { type: 'picked', files: [invoice], limits },
      { type: 'fingerprinted', id: '1', sha256: same },
      { type: 'checked', id: '1', duplicateOf: [] },
      { type: 'finished', id: '1', outcome: { kind: 'answered', status: 201, body: saved } },
      { type: 'picked', files: [invoice], limits },
      { type: 'fingerprinted', id: '2', sha256: same },
    );

    expect(states(line)).toEqual(['invoice.pdf done', 'invoice.pdf checking']);
    expect(check).toEqual([{ id: '2', sha256: same }]);
  });

  it('warns about a file of a later drop whose twin of an earlier drop is still sending', () => {
    const { line, check } = after(
      emptyLine,
      { type: 'picked', files: [invoice], limits },
      { type: 'fingerprinted', id: '1', sha256: same },
      { type: 'checked', id: '1', duplicateOf: [] },
      { type: 'picked', files: [twin], limits },
      { type: 'fingerprinted', id: '2', sha256: same },
    );

    expect(states(line)).toEqual(['invoice.pdf sending', 'invoice (1).pdf duplicate']);
    expect(warningAt(line, 1).status).toBe(warning);
    expect(check).toBeUndefined();
  });

  it('warns about a file whose twin of an earlier drop is still being checked', () => {
    const { line, check } = after(
      emptyLine,
      { type: 'picked', files: [invoice], limits },
      { type: 'fingerprinted', id: '1', sha256: same },
      { type: 'picked', files: [twin], limits },
      { type: 'fingerprinted', id: '2', sha256: same },
    );

    expect(states(line)).toEqual(['invoice.pdf checking', 'invoice (1).pdf duplicate']);
    expect(check).toBeUndefined();
  });

  it('asks the api about a file whose twin of the same drop already failed', () => {
    const { line, check } = after(
      firstSending(),
      { type: 'finished', id: '1', outcome: { kind: 'connection-dropped' } },
      { type: 'fingerprinted', id: '2', sha256: same },
    );

    expect(states(line)[1]).toBe('invoice (1).pdf checking');
    expect(check).toEqual([{ id: '2', sha256: same }]);
  });

  it('asks the api about a file whose fingerprint matches no other in the batch', () => {
    const { check } = after(firstSending(), {
      type: 'fingerprinted',
      id: '2',
      sha256: fingerprintOf('b'),
    });

    expect(check).toEqual([{ id: '2', sha256: fingerprintOf('b') }]);
  });
});

describe('answering all the Duplicates at once', () => {
  it('offers "Skip all N duplicates" and "Upload all anyway" only with 2 or more waiting', () => {
    expect(panelActions(lineWith(3, { duplicates: ['1', '2'] }))).toMatchObject({
      answerAllDuplicates: 'Skip all 2 duplicates',
    });
    expect(panelActions(lineWith(3, { duplicates: ['1'] })).answerAllDuplicates).toBeUndefined();
    expect(
      panelActions(lineWith(3, { duplicates: ['1', '2'], skipped: ['1'] })).answerAllDuplicates,
    ).toBeUndefined();
  });

  it('skips every waiting Duplicate, sending none of them', () => {
    const { line, start } = after(lineWith(5, { duplicates: ['1', '3', '4'] }), {
      type: 'skippedAllDuplicates',
    });

    expect(states(line)).toEqual([
      '1.pdf skipped',
      '2.pdf sending',
      '3.pdf skipped',
      '4.pdf skipped',
      '5.pdf sending',
    ]);
    expect(start).toEqual([]);
  });

  it('uploads every waiting Duplicate anyway, at the back of the line, with no new check', () => {
    const { line, start, fingerprint } = after(lineWith(3, { duplicates: ['1', '2'] }), {
      type: 'uploadedAllAnyway',
    });

    expect(states(line)).toEqual(['3.pdf sending', '1.pdf sending', '2.pdf sending']);
    expect(names(start)).toEqual(['1.pdf', '2.pdf']);
    expect(fingerprint).toBeUndefined();
  });
});

describe('a skipped Duplicate', () => {
  const skipped = lineWith(1, { duplicates: ['1'], skipped: ['1'] });

  it('stays struck through, and Clear finished is offered for it', () => {
    expect(skipped.files.map(statusText)).toEqual(['Skipped']);
    expect(panelActions(skipped).clearFinished).toBe(true);
  });

  it('can be uploaded after all, as a plain upload with no new check', () => {
    const { line, start, fingerprint } = after(skipped, { type: 'uploadedAfterAll', id: '1' });

    expect(states(line)).toEqual(['1.pdf sending']);
    expect(names(start)).toEqual(['1.pdf']);
    expect(fingerprint).toBeUndefined();
  });

  it('goes away on Clear finished', () => {
    const line = lineWith(2, { duplicates: ['1'], skipped: ['1'], done: ['2'] });

    expect(after(line, { type: 'clearedFinished' }).line.files).toEqual([]);
  });
});

describe('the Duplicates header on the folded phone sheet', () => {
  it('counts the waiting Duplicates and offers Skip all from 2 of them', () => {
    expect(duplicatesHeader(lineWith(4, { duplicates: ['1', '2', '3'] }))).toEqual({
      text: '3 files already exist',
      skipAll: true,
    });
    expect(duplicatesHeader(lineWith(2, { duplicates: ['1'] }))).toEqual({
      text: '1 file already exists',
      skipAll: false,
    });
    expect(duplicatesHeader(lineWith(2))).toBeUndefined();
  });
});

describe("when the check couldn't run but the api finds a match after storing", () => {
  /** File 1 answered as kept, the reply naming `duplicateOf`. */
  const answered = (line: UploadLine, duplicateOf: unknown[]) =>
    after(line, {
      type: 'finished',
      id: '1',
      outcome: { kind: 'answered', status: 201, body: { ...saved, duplicateOf } },
    });
  /** File 1 sending with no check, since its fingerprint couldn't be worked out. */
  const sentUnchecked = () =>
    after(
      emptyLine,
      { type: 'picked', files: pdfs(1), limits },
      { type: 'fingerprinted', id: '1', sha256: undefined },
    ).line;

  it('says on the done row that the file already existed, and stays open for an answer', () => {
    const { line, saved: document } = answered(sentUnchecked(), [kept]);

    expect(document).toMatchObject({ id: saved.id });
    expect(line.files[0]).toMatchObject({ state: 'done', alreadyExisted: [kept] });
    expect(line.files.map(statusText)).toEqual([
      'This file already existed. Already kept as Office lease.',
    ]);
    expect(closesByItself(line, false)).toBe(false);
  });

  it('gives a plain done row when the reply names no match', () => {
    const { line } = answered(sentUnchecked(), []);

    expect(line.files.map(statusText)).toEqual(['Uploaded']);
    expect(closesByItself(line, false)).toBe(true);
  });

  it('ignores the reply match after Upload anyway', () => {
    const anyway = after(withDuplicate(1), { type: 'uploadedAnyway', id: '1' }).line;
    const { line } = answered(anyway, [kept]);

    expect(line.files.map(statusText)).toEqual(['Uploaded']);
  });

  it('moves the new copy to the trash on "Move the new copy to the trash"', () => {
    const done = answered(sentUnchecked(), [kept]).line;
    const { line, trash } = after(done, { type: 'trashedNewCopy', id: '1' });

    expect(trash).toEqual([{ id: '1', document: { ...saved, duplicateOf: [kept] } }]);
    expect(states(line)).toEqual(['1.pdf trashed']);
    expect(line.files.map(statusText)).toEqual(['New copy moved to the trash']);
  });

  it('counts a new copy moved to the trash as already existed, not as skipped', () => {
    const done = answered(sentUnchecked(), [kept]).line;
    const { line } = after(done, { type: 'trashedNewCopy', id: '1' });

    expect(panelSummary(line)).toEqual({
      title: '0 uploaded',
      detail: '1 already existed',
      state: 'done',
    });
    expect(panelActions(line).clearFinished).toBe(true);
    expect(after(line, { type: 'clearedFinished' }).line.files).toEqual([]);
  });

  it('never uploads a new copy moved to the trash after all', () => {
    const done = answered(sentUnchecked(), [kept]).line;
    const trashed = after(done, { type: 'trashedNewCopy', id: '1' }).line;
    const { line, start } = after(trashed, { type: 'uploadedAfterAll', id: '1' });

    expect(states(line)).toEqual(['1.pdf trashed']);
    expect(start).toEqual([]);
  });

  it('shows the done row again, with why, when the new copy could not be moved', () => {
    const done = answered(sentUnchecked(), [kept]).line;
    const { line } = after(
      done,
      { type: 'trashedNewCopy', id: '1' },
      { type: 'newCopyNotTrashed', id: '1', note: 'Not moved to the trash. Try again.' },
    );

    expect(line.files[0]).toMatchObject({
      state: 'done',
      alreadyExisted: [kept],
      note: 'Not moved to the trash. Try again.',
    });
  });
});
