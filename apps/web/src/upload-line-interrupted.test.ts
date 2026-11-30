import { describe, expect, it } from 'vitest';
import { lineWith, limits, names, pdfs, states, nextUnique } from './testing/upload-line';
import { signOutQuestion } from './upload-leaving';
import { isRunning } from './upload-line';

const answered = (status: number, code: string, detail: string) => ({
  kind: 'answered' as const,
  status,
  body: { type: 'about:blank', title: code, status, code, detail },
});
const notAllowed = answered(403, 'not_allowed', "Your role doesn't allow this.");
const sessionEnded = answered(401, 'not_signed_in', 'Sign in first.');
const roleLost = 'Your role no longer allows uploading. Nothing was saved.';

describe('when the role no longer allows uploading mid-batch', () => {
  it('fails that file and every waiting file with no Retry, lets sending files finish, and starts nothing', () => {
    const { line, start, refresh } = nextUnique(lineWith(6), {
      type: 'finished',
      id: '1',
      outcome: notAllowed,
    });

    expect(states(line)).toEqual([
      '1.pdf failed',
      '2.pdf sending',
      '3.pdf sending',
      '4.pdf failed',
      '5.pdf failed',
      '6.pdf failed',
    ]);
    for (const file of line.files.filter(({ state }) => state === 'failed')) {
      expect(file).toMatchObject({ message: roleLost, canRetry: false });
    }
    expect(start).toEqual([]);
    expect(refresh).toBe(true);
  });

  it('lets a sending file still finish, and starts nothing in its place', () => {
    const stopped = nextUnique(lineWith(4), {
      type: 'finished',
      id: '1',
      outcome: notAllowed,
    }).line;

    const { line, start } = nextUnique(stopped, {
      type: 'finished',
      id: '2',
      outcome: { kind: 'connection-dropped' },
    });

    expect(states(line)).toEqual(['1.pdf failed', '2.pdf failed', '3.pdf sending', '4.pdf failed']);
    expect(start).toEqual([]);
  });

  it('soft-refreshes the page only once for the whole batch', () => {
    const stopped = nextUnique(lineWith(4), {
      type: 'finished',
      id: '1',
      outcome: notAllowed,
    }).line;

    const second = nextUnique(stopped, { type: 'finished', id: '2', outcome: notAllowed });

    expect(second.line.files[1]).toMatchObject({ message: roleLost, canRetry: false });
    expect(second.refresh).toBeUndefined();
  });

  it('starts nothing more: a new pick or a Retry fails at once with the same message', () => {
    let line = lineWith(4, { failed: ['1'] });
    line = nextUnique(line, { type: 'finished', id: '2', outcome: notAllowed }).line;

    const retried = nextUnique(line, { type: 'retried', id: '1' });
    const picked = nextUnique(retried.line, { type: 'picked', files: pdfs(1, 9), limits });

    expect(retried.start).toEqual([]);
    expect(picked.start).toEqual([]);
    expect(states(picked.line)).toEqual([
      '2.pdf failed',
      '3.pdf sending',
      '4.pdf sending',
      '1.pdf failed',
      '9.pdf failed',
    ]);
    expect(picked.line.files.at(-1)).toMatchObject({ message: roleLost, canRetry: false });
  });

  it('starts a fresh batch normally once the panel is closed', () => {
    const stopped = nextUnique(lineWith(1), {
      type: 'finished',
      id: '1',
      outcome: notAllowed,
    }).line;

    const closed = nextUnique(stopped, { type: 'closed' }).line;
    const { start } = nextUnique(closed, { type: 'picked', files: pdfs(1), limits });

    expect(names(start)).toEqual(['1.pdf']);
  });
});

describe('when the session ends mid-batch', () => {
  it('asks for sign-in at once and starts nothing else', () => {
    const { line, start, signIn } = nextUnique(lineWith(5), {
      type: 'finished',
      id: '1',
      outcome: sessionEnded,
    });

    expect(signIn).toBe(true);
    expect(start).toEqual([]);
    expect(states(line)).toEqual([
      '1.pdf failed',
      '2.pdf sending',
      '3.pdf sending',
      '4.pdf waiting',
      '5.pdf waiting',
    ]);
  });

  it('turns off the leave warning and the sign-out question at once', () => {
    const { line } = nextUnique(lineWith(5), {
      type: 'finished',
      id: '1',
      outcome: sessionEnded,
    });

    expect(isRunning(line)).toBe(false);
    expect(signOutQuestion(line)).toBeUndefined();
  });

  it('starts nothing as the other files finish', () => {
    const ended = nextUnique(lineWith(5), {
      type: 'finished',
      id: '1',
      outcome: sessionEnded,
    }).line;

    const { start, signIn } = nextUnique(ended, {
      type: 'finished',
      id: '2',
      outcome: sessionEnded,
    });

    expect(start).toEqual([]);
    expect(signIn).toBeUndefined();
  });
});

describe("when the level in the file's folder no longer allows uploading", () => {
  const levelTooLow = answered(
    403,
    'level_too_low',
    "Your level in this folder doesn't allow this.",
  );

  it('fails that file alone with the reason and no Retry, keeps the others going, and soft-refreshes', () => {
    const { line, start, refresh } = nextUnique(lineWith(6), {
      type: 'finished',
      id: '1',
      outcome: levelTooLow,
    });

    expect(line.files[0]).toMatchObject({
      state: 'failed',
      message: "Your level in this folder doesn't allow this.",
      canRetry: false,
    });
    expect(states(line).slice(1)).toEqual([
      '2.pdf sending',
      '3.pdf sending',
      '4.pdf sending',
      '5.pdf waiting',
      '6.pdf waiting',
    ]);
    expect(start).toHaveLength(1);
    expect(refresh).toBe(true);
  });
});
