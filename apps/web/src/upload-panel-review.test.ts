import { describe, expect, it } from 'vitest';
import { kept, lineWith } from './testing/upload-line';
import { nextLine, type UploadLine } from './upload-line';
import { keptFacts, panelActions, reviewStep, statusText } from './upload-panel-view';

// The Review panel walks the Duplicates waiting for an answer one at a time. It reads and answers
// the same upload line as the panel's rows, so an answer in one place shows in the other.

/** The walk over `line`, step by step, as the panel holds it between renders. */
function walk(line: UploadLine, walked: readonly string[] = []) {
  const step = reviewStep(line, walked);
  return { step, walked: step?.walked ?? walked };
}

const answer = (line: UploadLine, type: 'skipped' | 'uploadedAnyway', id: string) =>
  nextLine(line, { type, id }).line;

describe('the Review panel', () => {
  it('walks the waiting Duplicates one at a time: "1 of 3"', () => {
    const line = lineWith(5, { duplicates: ['1', '3', '4'] });

    const { step } = walk(line);

    expect(step?.file.file.name).toBe('1.pdf');
    expect(step?.position).toBe('1 of 3');
    expect(step?.sameForOthers).toBe('Do the same for the other 2');
  });

  it('moves on once the shown Duplicate is answered, in the panel or on its row', () => {
    let line = lineWith(5, { duplicates: ['1', '3', '4'] });
    let { walked } = walk(line);

    line = answer(line, 'skipped', '1');
    const second = walk(line, walked);
    walked = second.walked;
    expect(second.step?.file.file.name).toBe('3.pdf');
    expect(second.step?.position).toBe('2 of 3');
    expect(second.step?.sameForOthers).toBe('Do the same for the other 1');
    const first = line.files.find(({ id }) => id === '1');
    expect(first && statusText(first)).toBe('Skipped');

    line = answer(line, 'uploadedAnyway', '3');
    const third = walk(line, walked);
    expect(third.step?.file.file.name).toBe('4.pdf');
    expect(third.step?.position).toBe('3 of 3');
    expect(third.step?.sameForOthers).toBeUndefined();

    expect(walk(answer(line, 'skipped', '4'), third.walked).step).toBeUndefined();
  });

  it('passes over a Duplicate answered on its row before its turn came', () => {
    let line = lineWith(5, { duplicates: ['1', '3', '4'] });
    const { walked } = walk(line);

    line = answer(line, 'uploadedAnyway', '3');
    line = answer(line, 'skipped', '1');

    expect(walk(line, walked).step?.position).toBe('3 of 3');
  });

  it('answers the rest the same way with "Do the same for the other N"', () => {
    const line = lineWith(5, { duplicates: ['1', '3', '4'] });
    const step = reviewStep(line, []);
    if (!step) throw new Error('Nothing to walk');

    const skipped = nextLine(line, step.answer('skip', true)).line;
    expect(skipped.files.map(({ state }) => state)).toEqual([
      'skipped',
      'sending',
      'skipped',
      'skipped',
      'sending',
    ]);

    const anyway = nextLine(line, step.answer('uploadAnyway', false)).line;
    expect(anyway.files.filter(({ state }) => state === 'duplicate')).toHaveLength(2);
    expect(walk(anyway, step.walked).step?.position).toBe('2 of 3');
  });

  it('adds Duplicates found while the walk is open to its end', () => {
    const line = lineWith(5, { duplicates: ['1', '3'] });
    const { walked } = walk(line);
    const more = lineWith(5, { duplicates: ['1', '3', '4'] });

    expect(walk(more, walked).step?.position).toBe('1 of 3');
  });

  it('has nothing to walk while no Duplicate waits', () => {
    expect(walk(lineWith(3)).step).toBeUndefined();
  });
});

describe('the Review action', () => {
  it('is offered while a Duplicate waits for an answer', () => {
    expect(panelActions(lineWith(3, { duplicates: ['2'] })).review).toBe(true);
    expect(panelActions(lineWith(3)).review).toBe(false);
    expect(panelActions(lineWith(3, { duplicates: ['2'], skipped: ['2'] })).review).toBe(false);
  });
});

describe('the kept document in the Review panel', () => {
  it('names the version the file matches, and whether it is the current one', () => {
    expect(keptFacts(kept, null)).toEqual({
      version: 'Version 1, the current one',
      folder: 'Documents',
    });
    expect(
      keptFacts({ ...kept, versionNumber: 2, isCurrentVersion: false }, { name: 'Leases' }),
    ).toEqual({ version: 'Version 2, not the current one', folder: 'Leases' });
  });

  it('says a match in the trash is there, and to restore it from the trash instead', () => {
    expect(keptFacts({ ...kept, inTrash: true }, undefined)).toEqual({
      version: 'Version 1, the current one',
      trash: {
        tag: 'In the trash',
        restore: { text: 'Restore it from the trash instead', href: '/trash' },
      },
    });
  });
});
