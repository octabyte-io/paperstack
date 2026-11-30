// Duplicates in `pnpm smoke` (scripts/smoke.ts): the same bytes uploaded twice over HTTP through the
// web port are both kept, the second reply's `duplicateOf` names the first document, and the
// duplicate check by SHA-256 agrees, before and after the api restarts.
import { realPdf } from '@paperstack/config/test-files';
import { type DuplicateMatch, expectEqual, get, sha256, step, uploadFile } from './smoke-http.ts';

/** The bytes uploaded twice, and the document the first upload made. */
export interface KeptTwice {
  sha256: string;
  first: DuplicateMatch;
}

/**
 * Uploads the same small PDF twice, checks neither upload is refused, the first reply names no
 * duplicate and the second names the first document, and answers what the check should name.
 */
export async function uploadTwice(cookie: string): Promise<KeptTwice> {
  const bytes = realPdf(4096);
  let kept: KeptTwice | undefined;
  // Sent once: trying again would upload more copies.
  await step(
    'POST /api/v1/documents keeps the same bytes twice; the second reply names the first',
    async () => {
      const first = await uploadFile(cookie, 'smoke-same-bytes.pdf', bytes);
      const second = await uploadFile(cookie, 'smoke-same-bytes again.pdf', bytes);
      expectEqual([first.status, second.status], [201, 201], 'upload statuses');
      expectEqual(first.duplicateOf, [], "first reply's duplicateOf");
      const match = {
        documentId: first.document.id,
        title: 'smoke-same-bytes',
        versionNumber: 1,
        isCurrentVersion: true,
        inTrash: false,
      };
      expectEqual(second.duplicateOf, [match], "second reply's duplicateOf");
      kept = { sha256: sha256(bytes), first: match };
    },
    0,
  );
  if (!kept) throw new Error('The same bytes were not uploaded twice.');
  return kept;
}

/** Checks that `GET /api/v1/uploads/duplicates` names both copies, the first as the reply did. */
export async function checkAgrees(cookie: string, kept: KeptTwice, when: string): Promise<void> {
  await step(`GET /api/v1/uploads/duplicates names the kept copies${when}`, async () => {
    const answer = await get(`/api/v1/uploads/duplicates?sha256=${kept.sha256}`, cookie);
    const { duplicateOf } = JSON.parse(answer.body) as { duplicateOf: DuplicateMatch[] };
    expectEqual(answer.status, 200, 'duplicate check status');
    expectEqual(duplicateOf.length, 2, 'documents named');
    expectEqual(
      duplicateOf.find(({ documentId }) => documentId === kept.first.documentId),
      kept.first,
      'the first upload',
    );
  });
}
