import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { errorFrames, errorText } from './logged-error.js';

// What a log line may say of an error (ADR 0130): types, cleaned messages and frames only.

/** A failed query as Drizzle throws it: the parameters on its second line, the database's detail on its cause. */
function failedQuery(): Error {
  const cause = Object.assign(
    new Error('duplicate key value violates unique constraint "users_email_unique"'),
    { name: 'error', detail: 'Key (email)=(quill.marker@example.org) already exists.' },
  );
  return Object.assign(
    new Error(
      'Failed query: insert into users (email) values ($1)\nparams: quill.marker@example.org',
      {
        cause,
      },
    ),
    { name: 'DrizzleQueryError', params: ['quill.marker@example.org'] },
  );
}

describe('an error in a log line', () => {
  it('shows each type and cleaned message of the chain, never the parameters or the detail', () => {
    expect(errorText(failedQuery())).toBe(
      'DrizzleQueryError: Failed query: insert into users (email) values ($1) ← error: duplicate key value violates unique constraint "[removed]"',
    );
  });

  it('cleans emails and file paths out of a message', () => {
    expect(errorText(new Error('Could not read /srv/files/Lease.pdf for ann@example.com'))).toBe(
      'Could not read [removed] for [removed]',
    );
  });

  it('shows a schema refusal by its issues’ messages', () => {
    const refused = z.strictObject({ name: z.string() }).safeParse({ name: 'x', extra: 1 });
    expect(errorText(refused.error)).toBe('ZodError: Unrecognized key: "[removed]"');
  });

  it('names a thrown value that is not an error by its kind only', () => {
    expect(errorText('ann@example.com')).toBe('A string was thrown');
  });

  it('keeps the frames of the chain, each error named by its type only', () => {
    const frames = errorFrames(failedQuery()) ?? '';
    expect(frames).toMatch(/^DrizzleQueryError\n\s+at /);
    expect(frames).toContain('\nCaused by error\n');
    expect(frames).not.toContain('marker');
    expect(errorFrames('text')).toBeUndefined();
  });
});
