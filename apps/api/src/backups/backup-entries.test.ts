import { describe, expect, it } from 'vitest';
import { StorageUnreachableError } from './backup-entries.js';

describe('StorageUnreachableError', () => {
  it('says what failed, taken from the cause', () => {
    expect(
      new StorageUnreachableError(new Error('connect ECONNREFUSED 127.0.0.1:3900')).message,
    ).toBe('connect ECONNREFUSED 127.0.0.1:3900');
  });

  // Node tries both addresses of `localhost` and, when neither answers, fails with an AggregateError whose
  // own message is empty: the reason is in its code and in each address's error.
  it('says what failed when the cause has no message of its own', () => {
    const refused = Object.assign(
      new AggregateError(
        [
          new Error('connect ECONNREFUSED ::1:3900'),
          new Error('connect ECONNREFUSED 127.0.0.1:3900'),
        ],
        '',
      ),
      { code: 'ECONNREFUSED' },
    );

    expect(new StorageUnreachableError(refused).message).toBe(
      'connect ECONNREFUSED ::1:3900; connect ECONNREFUSED 127.0.0.1:3900',
    );
    expect(
      new StorageUnreachableError(Object.assign(new Error(''), { code: 'ECONNRESET' })).message,
    ).toBe('ECONNRESET');
  });
});
