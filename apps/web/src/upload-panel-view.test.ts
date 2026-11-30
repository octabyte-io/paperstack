import { describe, expect, it } from 'vitest';
import {
  lineWith,
  limits,
  MB,
  pdfs,
  saved,
  states,
  survey,
  nextUnique,
  tooMany,
} from './testing/upload-line';
import { emptyLine, nextLine, type UploadLine } from './upload-line';
import {
  closesByItself,
  inPanelOrder,
  isPanelOpen,
  overallProgress,
  panelActions,
  panelSummary,
  pausedText,
  statusText,
} from './upload-panel-view';

describe('the upload panel', () => {
  it('sums up a running batch: how many are uploaded and failed, sending and waiting', () => {
    expect(panelSummary(lineWith(20, { done: ['1', '2', '3', '4', '5'], failed: ['6'] }))).toEqual({
      title: '5 of 20 uploaded · 1 failed',
      detail: '3 sending · 11 waiting',
      state: 'running',
    });
    expect(panelSummary(lineWith(2))).toEqual({
      title: '0 of 2 uploaded',
      detail: '2 sending · 0 waiting',
      state: 'running',
    });
  });

  it('counts files still being checked as checking, not as sending', () => {
    const { line } = nextLine(emptyLine, { type: 'picked', files: pdfs(4), limits });

    expect(panelSummary(line)).toMatchObject({
      title: '0 of 4 uploaded',
      detail: '3 checking · 0 sending · 1 waiting',
    });
  });

  it('sums up an ended batch', () => {
    expect(panelSummary(lineWith(2, { done: ['1', '2'] }))).toEqual({
      title: '2 uploaded',
      detail: 'All done',
      state: 'done',
    });
    expect(panelSummary(lineWith(3, { done: ['1', '2'], failed: ['3'] }))).toEqual({
      title: '2 uploaded · 1 failed',
      detail: 'Some files need a look',
      state: 'failed',
    });
  });

  it('counts the Duplicates waiting for an answer while files run', () => {
    const duplicates = ['1', '2', '3', '4', '5', '6'];
    const done = ['7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18'];

    expect(panelSummary(lineWith(40, { duplicates, done }))).toEqual({
      title: '12 of 40 uploaded · 6 already exist',
      detail: '3 sending · 19 waiting',
      state: 'running',
    });
  });

  it('sums up an ended batch with skipped files and files uploaded anyway', () => {
    const others = Array.from({ length: 34 }, (_, at) => String(at + 7));
    const line = lineWith(40, {
      duplicates: ['1', '2', '3', '4', '5', '6'],
      skipped: ['1', '2', '3', '4', '5'],
      anyway: ['6'],
      done: [...others, '6'],
    });

    expect(panelSummary(line)).toEqual({
      title: '35 uploaded · 5 skipped',
      detail: '5 already existed · 1 uploaded anyway',
      state: 'done',
    });
  });

  it('asks for an answer when the batch ended with Duplicates still waiting', () => {
    expect(panelSummary(lineWith(3, { duplicates: ['1', '2'], done: ['3'] }))).toEqual({
      title: '1 uploaded · 2 already exist',
      detail: 'Skip them or upload them anyway',
      state: 'failed',
    });
    expect(panelSummary(lineWith(2, { duplicates: ['1'], done: ['2'] }))).toEqual({
      title: '1 uploaded · 1 already exists',
      detail: 'Skip it or upload it anyway',
      state: 'failed',
    });
  });

  it('sums up a pick that added nothing', () => {
    const { line } = nextUnique(emptyLine, { type: 'picked', files: pdfs(140), limits });

    expect(panelSummary(line)).toEqual({
      title: 'Nothing was uploaded',
      detail: '',
      state: 'failed',
    });
  });

  it('lists failed files first, then sending, then waiting, then done, each in pick order', () => {
    const line = lineWith(9, { done: ['1', '3'], failed: ['2', '5'] });

    expect(states({ ...line, files: inPanelOrder(line) })).toEqual([
      '2.pdf failed',
      '5.pdf failed',
      '4.pdf sending',
      '6.pdf sending',
      '7.pdf sending',
      '8.pdf waiting',
      '9.pdf waiting',
      '1.pdf done',
      '3.pdf done',
    ]);
  });

  it('shows how far the whole batch is, by size, while files run', () => {
    let line = nextUnique(emptyLine, {
      type: 'picked',
      files: [{ name: 'a.pdf', size: 3 * MB }, ...pdfs(3), survey],
      limits,
    }).line;
    line = nextUnique(line, { type: 'progress', id: '1', sent: 0.5 }).line;
    line = nextUnique(line, {
      type: 'finished',
      id: '2',
      outcome: { kind: 'answered', status: 201, body: saved },
    }).line;

    // 1.5 MB of a.pdf and all of 1.pdf sent, of 6 MB (the refused survey doesn't count).
    expect(overallProgress(line)).toBeCloseTo(2.5 / 6);
    expect(overallProgress(lineWith(1, { done: ['1'] }))).toBeUndefined();
  });

  it('tells each file where it is', () => {
    const line = lineWith(6, { done: ['1'], failed: ['2'] });
    const sending = nextUnique(line, { type: 'progress', id: '3', sent: 0.644 }).line;

    expect(sending.files.map(statusText)).toEqual([
      'Uploaded',
      'The upload stopped because the connection dropped. Nothing was saved.',
      '64%',
      '0%',
      '0%',
      'Waiting · 1 MB',
    ]);
  });

  it('closes by itself on Documents only once the batch has ended and every file worked', () => {
    expect(closesByItself(lineWith(2, { done: ['1', '2'] }), false)).toBe(true);
    expect(closesByItself(lineWith(2, { done: ['1'] }), false)).toBe(false);
    expect(closesByItself(lineWith(2, { done: ['1'], failed: ['2'] }), false)).toBe(false);
    expect(closesByItself(emptyLine, false)).toBe(false);
  });

  it('stays open on the other pages until the person comes back to Documents or closes it', () => {
    expect(closesByItself(lineWith(2, { done: ['1', '2'] }), true)).toBe(false);
  });

  it('still closes by itself and shows all done when only a note was added', () => {
    const capped = nextUnique(lineWith(1, { done: ['1'] }), {
      type: 'picked',
      files: pdfs(101),
      limits,
    }).line;
    const withFolder = lineWith(1, { done: ['1'] });
    const skipped = nextUnique(
      nextUnique(emptyLine, { type: 'picked', files: pdfs(1), folders: 1, limits }).line,
      { type: 'finished', id: '1', outcome: { kind: 'answered', status: 201, body: saved } },
    ).line;

    for (const line of [capped, skipped]) {
      expect(line.note).toBeDefined();
      expect(closesByItself(line, false)).toBe(true);
      expect(panelSummary(line)).toEqual(panelSummary(withFolder));
    }
    expect(panelSummary(skipped)).toEqual({
      title: '1 uploaded',
      detail: 'All done',
      state: 'done',
    });
  });

  it('starts open on a wide screen and folded on a phone, until the person folds or unfolds it', () => {
    expect(isPanelOpen(undefined, false)).toBe(true);
    expect(isPanelOpen(undefined, true)).toBe(false);
    expect(isPanelOpen(true, true)).toBe(true);
    expect(isPanelOpen(false, false)).toBe(false);
  });

  it('offers Clear finished only with done files, and Cancel all only while files run', () => {
    expect(panelActions(lineWith(2, { done: ['1'] }))).toMatchObject({
      clearFinished: true,
      cancelAll: true,
    });
    expect(panelActions(lineWith(2, { done: ['1'], failed: ['2'] }))).toMatchObject({
      clearFinished: true,
      cancelAll: false,
    });
    expect(panelActions(lineWith(2, { failed: ['1'] }))).toMatchObject({
      clearFinished: false,
      cancelAll: true,
    });
  });

  it('offers Retry all failed only for 2 or more failed files that could work', () => {
    const big = (line: UploadLine) =>
      nextUnique(line, { type: 'picked', files: [survey, survey], limits }).line;

    expect(panelActions(lineWith(3, { failed: ['1', '2'] })).retryAllFailed).toBe(true);
    expect(panelActions(lineWith(3, { failed: ['1'] })).retryAllFailed).toBe(false);
    expect(panelActions(big(lineWith(3, { failed: ['1'] }))).retryAllFailed).toBe(false);
    expect(panelActions(big(emptyLine)).retryAllFailed).toBe(false);
  });

  it('says the line is paused, and for how long, while too many uploads wait', () => {
    const paused = (retryAfter: string) =>
      nextUnique(lineWith(4), { type: 'finished', id: '1', outcome: tooMany(retryAfter) }).line;

    expect(pausedText(paused('3'))).toBe(
      'Paused: too many uploads at once. Continuing in 3 seconds',
    );
    expect(pausedText(paused('1'))).toBe(
      'Paused: too many uploads at once. Continuing in 1 second',
    );
    expect(pausedText(paused('90'))).toBe(
      'Paused: too many uploads at once. Continuing in 2 minutes',
    );
    const ticked = nextUnique(paused('3'), { type: 'pauseTicked' }).line;
    expect(pausedText(ticked)).toBe('Paused: too many uploads at once. Continuing in 2 seconds');
    expect(pausedText(lineWith(4))).toBeUndefined();
    const cancelled = nextUnique(paused('3'), { type: 'cancelledAll' }).line;
    expect(pausedText(cancelled)).toBeUndefined();
  });
});
