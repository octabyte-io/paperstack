import { describe, expect, it } from 'vitest';
import type { Document } from './document-list';
import { lineWith } from './testing/upload-line';
import { signOutQuestion, stopQuestion } from './upload-leaving';
import { emptyLine, isRunning, type LineFile } from './upload-line';

const file = { name: 'Lease 2026.pdf', size: 1024 };
const saved = { id: 'd1' } as Document;

const sending: LineFile = { id: '1', file, state: 'sending', sent: 0.4 };
const waiting: LineFile = { id: '2', file, state: 'waiting' };
const done: LineFile = { id: '3', file, state: 'done', document: saved };
const failed: LineFile = { id: '4', file, state: 'failed', message: 'Dropped.', canRetry: true };

const lineOf = (...files: LineFile[]) => ({ files, added: files.length });

describe('leaving while uploads run', () => {
  it('warns only while something is sending or waiting', () => {
    expect(isRunning(emptyLine)).toBe(false);
    expect(isRunning(lineOf(sending, done))).toBe(true);
    expect(isRunning(lineOf(waiting, failed))).toBe(true);
    expect(isRunning(lineOf(done, failed))).toBe(false);
  });

  it('asks before signing out, counting the uploads still sending or waiting', () => {
    expect(signOutQuestion(lineOf(sending, waiting, done, failed))).toBe(
      '2 uploads are still running. Signing out will stop them. Sign out anyway?',
    );
    expect(signOutQuestion(lineOf(waiting, done))).toBe(
      '1 upload is still running. Signing out will stop it. Sign out anyway?',
    );
  });

  it('signs out without asking when nothing is running', () => {
    expect(signOutQuestion(emptyLine)).toBeUndefined();
    expect(signOutQuestion(lineOf(done, failed))).toBeUndefined();
  });

  it('asks "Stop the N uploads…?" before closing only while files are unfinished', () => {
    expect(stopQuestion(lineWith(5, { done: ['1'] }))).toBe(
      "Stop the 4 uploads that haven't finished?",
    );
    expect(stopQuestion(lineWith(2, { done: ['1'] }))).toBe(
      "Stop the 1 upload that hasn't finished?",
    );
    expect(stopQuestion(lineWith(2, { done: ['1'], failed: ['2'] }))).toBeUndefined();
    expect(stopQuestion(emptyLine)).toBeUndefined();
  });
});
