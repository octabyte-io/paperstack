import { describe, expect, it } from 'vitest';
import { lineWith, limits, names, saved, states, survey, nextUnique } from './testing/upload-line';
import { emptyLine } from './upload-line';

describe('retry and cancel', () => {
  it('puts a retried file at the back of the line, behind the files already waiting', () => {
    const line = lineWith(5, { failed: ['1'] });
    expect(states(line)).toEqual([
      '1.pdf failed',
      '2.pdf sending',
      '3.pdf sending',
      '4.pdf sending',
      '5.pdf waiting',
    ]);

    const retried = nextUnique(line, { type: 'retried', id: '1' });

    expect(states(retried.line)).toEqual([
      '2.pdf sending',
      '3.pdf sending',
      '4.pdf sending',
      '5.pdf waiting',
      '1.pdf waiting',
    ]);
    expect(retried.start).toEqual([]);
  });

  it('starts a retried file at once when fewer than 3 are sending', () => {
    const { line, start } = nextUnique(lineWith(2, { failed: ['1'] }), {
      type: 'retried',
      id: '1',
    });

    expect(states(line)).toEqual(['2.pdf sending', '1.pdf sending']);
    expect(names(start)).toEqual(['1.pdf']);
  });

  it('retries only a failed file that trying again could help', () => {
    const refused = nextUnique(emptyLine, { type: 'picked', files: [survey], limits }).line;
    const running = lineWith(4);

    for (const [line, id] of [
      [refused, '1'],
      [running, '1'],
      [running, '4'],
    ] as const) {
      const change = nextUnique(line, { type: 'retried', id });
      expect(change.line).toEqual(line);
      expect(change.start).toEqual([]);
    }
  });

  it('retries every failed file that could work, at the back of the line in their order', () => {
    const big = nextUnique(lineWith(6, { failed: ['1', '2'] }), {
      type: 'picked',
      files: [survey],
      limits,
    }).line;

    const { line, start } = nextUnique(big, { type: 'retriedAllFailed' });

    expect(states(line)).toEqual([
      '3.pdf sending',
      '4.pdf sending',
      '5.pdf sending',
      '6.pdf waiting',
      `${survey.name} failed`,
      '1.pdf waiting',
      '2.pdf waiting',
    ]);
    expect(start).toEqual([]);
  });

  it('cancels a sending file: its request stops, it leaves the line and the next waiting one starts', () => {
    const { line, start, stop } = nextUnique(lineWith(5), { type: 'cancelled', id: '2' });

    expect(states(line)).toEqual([
      '1.pdf sending',
      '3.pdf sending',
      '4.pdf sending',
      '5.pdf waiting',
    ]);
    expect(names(start)).toEqual(['4.pdf']);
    expect(stop).toEqual(['2']);
  });

  it('cancels a waiting file: it leaves the line and nothing else changes', () => {
    const { line, start, stop } = nextUnique(lineWith(5), { type: 'cancelled', id: '4' });

    expect(states(line)).toEqual([
      '1.pdf sending',
      '2.pdf sending',
      '3.pdf sending',
      '5.pdf waiting',
    ]);
    expect(start).toEqual([]);
    expect(stop ?? []).toEqual([]);
  });

  it('removes a failed file from the line', () => {
    const { line, start, stop } = nextUnique(lineWith(2, { failed: ['1'] }), {
      type: 'cancelled',
      id: '1',
    });

    expect(states(line)).toEqual(['2.pdf sending']);
    expect(start).toEqual([]);
    expect(stop ?? []).toEqual([]);
  });

  it('keeps a done file when × reaches it', () => {
    const line = lineWith(2, { done: ['1'] });

    expect(nextUnique(line, { type: 'cancelled', id: '1' }).line).toEqual(line);
  });

  it('ignores late progress and answers for a cancelled file, so it never becomes a document', () => {
    const { line: cancelled } = nextUnique(lineWith(4), { type: 'cancelled', id: '1' });
    const late = [
      nextUnique(cancelled, { type: 'progress', id: '1', sent: 0.9 }),
      nextUnique(cancelled, {
        type: 'finished',
        id: '1',
        outcome: { kind: 'answered', status: 201, body: saved },
      }),
    ];

    for (const change of late) {
      expect(change.line).toEqual(cancelled);
      expect(change.start).toEqual([]);
      expect(change.saved).toBeUndefined();
    }
  });

  it('cancels everything still sending or waiting at once, keeping done and failed files', () => {
    const { line, start, stop } = nextUnique(lineWith(6, { done: ['1'], failed: ['2'] }), {
      type: 'cancelledAll',
    });

    expect(states(line)).toEqual(['1.pdf done', '2.pdf failed']);
    expect(start).toEqual([]);
    expect(stop).toEqual(['3', '4', '5']);
  });

  it('clears the done files from the line and keeps the rest', () => {
    const { line, start, stop } = nextUnique(lineWith(5, { done: ['1', '3'], failed: ['2'] }), {
      type: 'clearedFinished',
    });

    expect(states(line)).toEqual(['2.pdf failed', '4.pdf sending', '5.pdf sending']);
    expect(start).toEqual([]);
    expect(stop ?? []).toEqual([]);
  });

  it('stops every file still sending when the panel is closed', () => {
    const { line, start, stop } = nextUnique(lineWith(5, { done: ['1'] }), { type: 'closed' });

    expect(line.files).toEqual([]);
    expect(start).toEqual([]);
    expect(stop).toEqual(['2', '3', '4']);
  });
});
