import { describe, expect, it } from 'vitest';
import { lineWith, names, nextUnique, saved, states, tooMany } from './testing/upload-line';
import type { UploadOutcome } from './upload-answer';
import { isRunning, type UploadLine } from './upload-line';

const kept: UploadOutcome = { kind: 'answered', status: 201, body: saved };

/** The line once `seconds` of its pause have gone by, with the files that started meanwhile. */
function after(line: UploadLine, seconds: number) {
  let next = line;
  const start: string[] = [];
  for (let second = 0; second < seconds; second += 1) {
    const change = nextUnique(next, { type: 'pauseTicked' });
    next = change.line;
    start.push(...names(change.start));
  }
  return { line: next, start };
}

describe('a "Too many uploads" refusal', () => {
  it('pauses the whole line for Retry-After and puts the refused file back in line, not failed', () => {
    const { line, start } = nextUnique(lineWith(5), {
      type: 'finished',
      id: '1',
      outcome: tooMany('3'),
    });

    expect(states(line)).toEqual([
      '1.pdf waiting',
      '2.pdf sending',
      '3.pdf sending',
      '4.pdf waiting',
      '5.pdf waiting',
    ]);
    expect(line.pausedFor).toBe(3);
    expect(start).toEqual([]);
    expect(isRunning(line)).toBe(true);
  });

  it('starts nothing while paused, even as places free up', () => {
    let { line } = nextUnique(lineWith(5), { type: 'finished', id: '1', outcome: tooMany('3') });
    const change = nextUnique(line, { type: 'finished', id: '2', outcome: kept });
    line = change.line;

    expect(change.start).toEqual([]);
    expect(change.saved).toEqual(saved);
    expect(states(line)).toContain('1.pdf waiting');
    expect(states(line)).toContain('4.pdf waiting');
  });

  it('counts down each second, then carries on by itself, the refused file first', () => {
    let { line } = nextUnique(lineWith(5), { type: 'finished', id: '1', outcome: tooMany('3') });
    line = nextUnique(line, { type: 'finished', id: '2', outcome: kept }).line;

    const twoLeft = after(line, 1);
    expect(twoLeft.line.pausedFor).toBe(2);
    expect(twoLeft.start).toEqual([]);

    const over = after(line, 3);
    expect(over.line.pausedFor).toBeUndefined();
    expect(over.start).toEqual(['1.pdf', '4.pdf']);
    expect(states(over.line)).toEqual([
      '1.pdf sending',
      '2.pdf done',
      '3.pdf sending',
      '4.pdf sending',
      '5.pdf waiting',
    ]);
  });

  it('pauses again as often as the api refuses, for the longer wait', () => {
    let { line } = nextUnique(lineWith(5), { type: 'finished', id: '1', outcome: tooMany('2') });
    line = nextUnique(line, { type: 'finished', id: '2', outcome: tooMany('5') }).line;
    expect(line.pausedFor).toBe(5);
    line = nextUnique(line, { type: 'finished', id: '3', outcome: tooMany('1') }).line;
    expect(line.pausedFor).toBe(5);

    let resumed = after(line, 5);
    expect(resumed.start).toEqual(['1.pdf', '2.pdf', '3.pdf']);
    line = nextUnique(resumed.line, { type: 'finished', id: '1', outcome: tooMany('4') }).line;
    expect(line.pausedFor).toBe(4);
    expect(states(line)[0]).toBe('1.pdf waiting');

    resumed = after(line, 4);
    expect(resumed.start).toEqual(['1.pdf']);
    expect(states(resumed.line).filter((state) => state.endsWith('failed'))).toEqual([]);
  });

  it('waits a few seconds when the refusal has no usable Retry-After', () => {
    for (const retryAfter of [null, '', 'soon']) {
      const { line } = nextUnique(lineWith(2), {
        type: 'finished',
        id: '1',
        outcome: tooMany(retryAfter),
      });
      expect(line.pausedFor).toBe(5);
    }
  });

  it('lets files be cancelled while paused, and starts nothing for them', () => {
    let { line } = nextUnique(lineWith(5), { type: 'finished', id: '1', outcome: tooMany('3') });

    const one = nextUnique(line, { type: 'cancelled', id: '1' });
    expect(states(one.line)).not.toContain('1.pdf waiting');
    expect(one.start).toEqual([]);
    expect(one.line.pausedFor).toBe(3);

    const sending = nextUnique(one.line, { type: 'cancelled', id: '2' });
    expect(sending.stop).toEqual(['2']);
    expect(sending.start).toEqual([]);

    line = nextUnique(sending.line, { type: 'cancelledAll' }).line;
    expect(states(line)).toEqual([]);
    expect(isRunning(line)).toBe(false);
  });

  it('leaves other 429s, such as the brake, as failures', () => {
    const { line } = nextUnique(lineWith(2), {
      type: 'finished',
      id: '1',
      outcome: {
        kind: 'answered',
        status: 429,
        body: { code: 'too_many_attempts', detail: 'Too many tries.' },
        retryAfter: '3',
      },
    });

    expect(states(line)[0]).toBe('1.pdf failed');
    expect(line.pausedFor).toBeUndefined();
  });

  it('ignores a tick while not paused', () => {
    const line = lineWith(5);

    expect(nextUnique(line, { type: 'pauseTicked' }).line).toEqual(line);
  });
});
