import { describe, expect, it } from 'vitest';
import { loadIfAllowed } from './page-load';

describe("loading a page's data only when the role may open it", () => {
  it('never asks the api when the role may not open the page', async () => {
    let asked = 0;
    const load = () => {
      asked += 1;
      return Promise.resolve({ people: [] });
    };

    expect(await loadIfAllowed(false, load)).toEqual({ kind: 'not-allowed' });
    expect(asked).toBe(0);
  });

  it('hands over the data the api answered', async () => {
    expect(await loadIfAllowed(true, () => Promise.resolve({ people: ['Jane'] }))).toEqual({
      kind: 'loaded',
      data: { people: ['Jane'] },
    });
  });

  it.each(['signed-out', 'not-allowed', 'failed'] as const)(
    'says why when loading ended %s',
    async (refusal) => {
      expect(await loadIfAllowed(true, () => Promise.resolve(refusal))).toEqual({
        kind: refusal,
      });
    },
  );
});
