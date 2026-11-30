import { describe, expect, it } from 'vitest';
import { recentFolderIds, rememberFolder, type RecentStorage } from './recent-folders';

/** A browser storage kept in memory, as `localStorage` would keep it. */
function memoryStorage(): RecentStorage {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

const ann = { userId: 'ann', organizationId: 'acme' };

describe('the recent folders', () => {
  it('starts empty', () => {
    const storage = memoryStorage();

    expect(recentFolderIds(() => storage, ann)).toEqual([]);
  });

  it('lists the folders filed into, newest first, with no repeats', () => {
    const storage = memoryStorage();
    for (const id of ['taxes', 'clients', 'taxes', 'acme']) rememberFolder(() => storage, ann, id);

    expect(recentFolderIds(() => storage, ann)).toEqual(['acme', 'taxes', 'clients']);
  });

  it('remembers only the last 5', () => {
    const storage = memoryStorage();
    for (const id of ['f1', 'f2', 'f3', 'f4', 'f5', 'f6']) rememberFolder(() => storage, ann, id);

    expect(recentFolderIds(() => storage, ann)).toEqual(['f6', 'f5', 'f4', 'f3', 'f2']);
  });

  it('keeps each user in each organization apart', () => {
    const storage = memoryStorage();
    rememberFolder(() => storage, ann, 'taxes');
    rememberFolder(() => storage, { userId: 'bob', organizationId: 'acme' }, 'clients');
    rememberFolder(() => storage, { userId: 'ann', organizationId: 'globex' }, 'leases');

    expect(recentFolderIds(() => storage, ann)).toEqual(['taxes']);
    expect(recentFolderIds(() => storage, { userId: 'bob', organizationId: 'acme' })).toEqual([
      'clients',
    ]);
    expect(recentFolderIds(() => storage, { userId: 'ann', organizationId: 'globex' })).toEqual([
      'leases',
    ]);
  });

  it('reads anything garbled as empty, and starts afresh from it', () => {
    for (const garbled of ['soon', '{"a":1}', '[1,"taxes"]', 'null']) {
      const storage = memoryStorage();
      const key = recentKeyOf(storage);
      storage.setItem(key, garbled);

      expect(recentFolderIds(() => storage, ann)).toEqual([]);
      rememberFolder(() => storage, ann, 'acme');
      expect(recentFolderIds(() => storage, ann)).toEqual(['acme']);
    }
  });

  it('keeps working when browser storage is unavailable', () => {
    const blocked = (): RecentStorage => {
      throw new Error('SecurityError: storage is blocked');
    };
    const full: RecentStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };

    expect(() => {
      rememberFolder(blocked, ann, 'taxes');
      rememberFolder(() => full, ann, 'taxes');
    }).not.toThrow();
    expect(recentFolderIds(blocked, ann)).toEqual([]);
    expect(recentFolderIds(() => full, ann)).toEqual([]);
  });
});

/** The one key `rememberFolder` writes for Ann, found by watching it write. */
function recentKeyOf(storage: RecentStorage): string {
  let written = '';
  rememberFolder(
    () => ({
      getItem: () => null,
      setItem: (key) => {
        written = key;
      },
    }),
    ann,
    'x',
  );
  storage.setItem(written, '');
  return written;
}
