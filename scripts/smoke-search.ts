// Search in `pnpm smoke` (scripts/smoke.ts): the 20 MB document, titled "Smoke big file from
// Zürich", is found over HTTP through the web port by the accent-free "zurich" before and after the
// api restarts (so the image ran the search migration and has `unaccent`), and with its tag as a
// key word (so the image holds the shared search words reader), by the Viewer too, and empty
// search words are refused. A misspelled field name is refused with a guess at the word meant.
import { expectEqual, get, post, step } from './smoke-http.ts';

/** A word of the 20 MB document's title as typed without its accent ("Zürich"). */
const word = 'zurich';

/**
 * Checks that searching `word`, alone and with the key word `tag:"<tagName>"`, finds exactly
 * document `documentId` for the owner and the Viewer, and that a search with no words answers 400;
 * `when` ends the step names (such as " after the api restarts").
 */
export async function searchFinds(
  ownerCookie: string,
  viewerCookie: string,
  { documentId, tagName }: { documentId: string; tagName: string },
  when = '',
): Promise<void> {
  const withTag = `tag:"${tagName}" ${word}`;
  const finds = async (cookie: string, words = word) => {
    const found = await get(`/api/v1/search?q=${encodeURIComponent(words)}`, cookie);
    expectEqual(found.status, 200, 'GET /api/v1/search status');
    const { items } = JSON.parse(found.body) as { items: { id: string }[] };
    expectEqual(
      items.map(({ id }) => id),
      [documentId],
      'found documents',
    );
  };
  await step(`GET /api/v1/search?q=${word} finds the 20 MB file "from Zürich"${when}`, () =>
    finds(ownerCookie),
  );
  await step(`the Viewer's search finds it too, with 200${when}`, () => finds(viewerCookie));
  await step(`GET /api/v1/search?q=${withTag} finds it by its tag${when}`, () =>
    finds(ownerCookie, withTag),
  );
  await step(`the Viewer's search by its tag finds it too, with 200${when}`, () =>
    finds(viewerCookie, withTag),
  );
  await step(`GET /api/v1/search with an empty q answers 400${when}`, async () => {
    const refused = await get('/api/v1/search?q=', ownerCookie);
    expectEqual(refused.status, 400, 'GET /api/v1/search?q= status');
  });
}

/**
 * Checks that `custmer:x` is refused as search words not understood, guessing `customer:x` from a
 * text field "Customer" (the search words browser test makes it; made here if missing).
 */
export async function searchGuesses(ownerCookie: string): Promise<void> {
  await step(
    'a text field "Customer" exists',
    async () => {
      const listed = await get('/api/v1/fields', ownerCookie);
      expectEqual(listed.status, 200, 'GET /api/v1/fields status');
      const { items } = JSON.parse(listed.body) as { items: { name: string }[] };
      if (items.some(({ name }) => name.toLowerCase() === 'customer')) return;
      const made = await post('/api/v1/fields', { name: 'Customer', type: 'text' }, ownerCookie);
      expectEqual(made.status, 201, 'POST /api/v1/fields status');
    },
    0,
  );
  await step('GET /api/v1/search?q=custmer:x answers 400 guessing customer:x', async () => {
    const refused = await get(`/api/v1/search?q=${encodeURIComponent('custmer:x')}`, ownerCookie);
    expectEqual(refused.status, 400, 'GET /api/v1/search?q=custmer:x status');
    const { code, problems } = JSON.parse(refused.body) as {
      code: string;
      problems: { word: string; start: number; end: number; kind: string; suggestion?: string }[];
    };
    expectEqual(
      { code, problems },
      {
        code: 'search_words_not_understood',
        problems: [
          { word: 'custmer:x', start: 0, end: 9, kind: 'unknown_key', suggestion: 'customer:x' },
        ],
      },
      'problems',
    );
  });
}
