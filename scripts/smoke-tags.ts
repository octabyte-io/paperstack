// Tags in `pnpm smoke` (scripts/smoke.ts): a tag made and added to a document over HTTP through the
// web port (in one bulk call, then once more one at a time), counted on the tag list, filtered by
// on the documents list, refused to a Viewer, and still on the document after a restart.
import { expectEqual, get, post, put, step } from './smoke-http.ts';

interface Tag {
  id: string;
  name: string;
  color: string;
}

/**
 * Makes a tag as the owner and adds it to document `documentId` (by the bulk call, then the
 * one-document call), checks the tag list counts it on one document, that the documents list
 * filtered by it lists only that document and that the Viewer may not make tags or tag documents,
 * and answers the tag.
 */
export async function tagDocument(
  ownerCookie: string,
  viewerCookie: string,
  documentId: string,
): Promise<Tag> {
  let tag: Tag = { id: '', name: 'Smoke big files', color: 'teal' };
  // Sent once: trying again would answer 409 (the name is taken).
  await step(
    'POST /api/v1/tags makes a tag and answers 201',
    async () => {
      const made = await post('/api/v1/tags', { name: tag.name, color: tag.color }, ownerCookie);
      expectEqual(made.status, 201, 'POST /api/v1/tags status');
      const { id, name, color } = JSON.parse(made.body) as Tag;
      tag = { id, name, color };
      expectEqual({ name, color }, { name: 'Smoke big files', color: 'teal' }, 'tag');
    },
    0,
  );
  await step(
    'POST /api/v1/documents/tags adds the tag to the document in one bulk call',
    async () => {
      const changed = await post(
        '/api/v1/documents/tags',
        { documentIds: [documentId], add: [tag.id] },
        ownerCookie,
      );
      expectEqual(changed.status, 200, 'POST /api/v1/documents/tags status');
      const { items } = JSON.parse(changed.body) as { items: { id: string; tags: unknown }[] };
      expectEqual(
        items.map(({ id, tags }) => ({ id, tags })),
        [{ id: documentId, tags: [tag] }],
        'bulk answer',
      );
    },
  );
  await step('PUT /api/v1/documents/{id}/tags/{tagId} adds the tag again, quietly', async () => {
    const added = await put(`/api/v1/documents/${documentId}/tags/${tag.id}`, ownerCookie);
    expectEqual(added.status, 200, 'PUT /api/v1/documents/{id}/tags/{tagId} status');
    expectEqual((JSON.parse(added.body) as { tags?: unknown }).tags, [tag], 'document tags');
  });
  await step('GET /api/v1/tags counts the tag on 1 document', async () => {
    const listed = await get(`/api/v1/tags?q=${encodeURIComponent(tag.name)}`, ownerCookie);
    expectEqual(listed.status, 200, 'GET /api/v1/tags status');
    const items = (JSON.parse(listed.body) as { items: (Tag & { documentCount: number })[] }).items;
    expectEqual(
      items.map(({ id, documentCount }) => ({ id, documentCount })),
      [{ id: tag.id, documentCount: 1 }],
      'listed tags',
    );
  });
  await step('GET /api/v1/documents?tag= lists the tagged document', async () => {
    const listed = await get(`/api/v1/documents?tag=${tag.id}`, ownerCookie);
    expectEqual(listed.status, 200, 'GET /api/v1/documents?tag= status');
    const items = (JSON.parse(listed.body) as { items: { id: string }[] }).items;
    expectEqual(
      items.map(({ id }) => id),
      [documentId],
      'filtered documents',
    );
  });
  await step("the Viewer's new tag is refused with 403 not_allowed", async () => {
    const refused = await post('/api/v1/tags', { name: 'Not mine' }, viewerCookie);
    expectEqual(refused.status, 403, 'POST /api/v1/tags status');
    expectEqual((JSON.parse(refused.body) as { code?: unknown }).code, 'not_allowed', 'code');
  });
  await step("the Viewer's bulk tag call is refused with 403 not_allowed", async () => {
    const refused = await post(
      '/api/v1/documents/tags',
      { documentIds: [documentId], remove: [tag.id] },
      viewerCookie,
    );
    expectEqual(refused.status, 403, 'POST /api/v1/documents/tags status');
    expectEqual((JSON.parse(refused.body) as { code?: unknown }).code, 'not_allowed', 'code');
  });
  return tag;
}

/**
 * Checks that the one-document request answers document `documentId` with `tag` exactly as it was
 * made. Other tags may be there too: Auto-tag's "Tag existing documents" adds its file type's.
 */
export async function isTagged(cookie: string, documentId: string, tag: Tag): Promise<void> {
  const answer = await get(`/api/v1/documents/${documentId}`, cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/documents/{id} status');
  const { tags = [] } = JSON.parse(answer.body) as { tags?: Tag[] };
  expectEqual(
    tags.filter(({ id }) => id === tag.id),
    [tag],
    'the tag on the document',
  );
}
