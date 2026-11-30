import { describe, expect, it } from 'vitest';
import { loadAllPages, type PageAnswer } from './all-pages';

/** A list of `items` the api sends `size` at a time, recording the cursors it was asked with. */
function pagedList(items: string[], size: number) {
  const asked: (string | undefined)[] = [];
  const load = (cursor?: string): Promise<PageAnswer<string>> => {
    asked.push(cursor);
    const start = cursor === undefined ? 0 : Number(cursor);
    const end = start + size;
    return Promise.resolve({
      status: 200,
      page: {
        items: items.slice(start, end),
        nextCursor: end < items.length ? String(end) : null,
      },
    });
  };
  return { asked, load };
}

describe('loading every page of a list', () => {
  it('follows nextCursor until the last page, keeping the order', async () => {
    const list = pagedList(['a', 'b', 'c', 'd', 'e'], 2);

    expect(await loadAllPages(list.load)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(list.asked).toEqual([undefined, '2', '4']);
  });

  it('asks once for a list on one page', async () => {
    const list = pagedList(['a'], 50);

    expect(await loadAllPages(list.load)).toEqual(['a']);
    expect(list.asked).toEqual([undefined]);
  });

  it.each([
    [401, 'signed-out'],
    [403, 'not-allowed'],
    [500, 'failed'],
  ] as const)('answers a refused page (%i) with %s', async (status, outcome) => {
    let calls = 0;
    const load = (): Promise<PageAnswer<string>> => {
      calls += 1;
      return Promise.resolve(
        calls === 1 ? { status: 200, page: { items: ['a'], nextCursor: 'next' } } : { status },
      );
    };

    expect(await loadAllPages(load)).toBe(outcome);
  });

  it('answers failed when the api cannot be reached', async () => {
    expect(await loadAllPages(() => Promise.reject(new Error('down')))).toBe('failed');
  });
});
