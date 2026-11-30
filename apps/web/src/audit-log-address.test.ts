import { describe, expect, it } from 'vitest';
import { entryAddress, linkedEntryId } from './audit-log-address';

describe('the audit log’s address', () => {
  it('reads the entry it opens from ?entry=, the first one if repeated', () => {
    expect(linkedEntryId({ entry: 'e1' })).toBe('e1');
    expect(linkedEntryId({ entry: ['e1', 'e2'] })).toBe('e1');
    expect(linkedEntryId({})).toBeUndefined();
  });

  it('opens and closes an entry in the address, keeping the rest of it', () => {
    expect(entryAddress('/settings/audit-log', 'e1')).toBe('/settings/audit-log?entry=e1');
    expect(entryAddress('http://x.test/settings/audit-log?entry=e1&doer=me', 'e2')).toBe(
      '/settings/audit-log?entry=e2&doer=me',
    );
    expect(entryAddress('/settings/audit-log?doer=me&entry=e1', undefined)).toBe(
      '/settings/audit-log?doer=me',
    );
  });
});
