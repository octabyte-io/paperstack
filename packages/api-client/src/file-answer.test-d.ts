// Type tests: every file answer (downloads, previews, thumbnail, logo) resolves to its stream with
// the file's name, size and content type, through resource methods and `ps.request` alike.
import { describe, expectTypeOf, it } from 'vitest';

import { PaperStack, type Answer, type FileAnswer, type Route } from './index.js';

const ps = new PaperStack({ url: 'https://dms.example.com', token: 'pst_example' });

describe('file answer types', () => {
  it('has a stream body, and a name, size and content type that may be missing', () => {
    expectTypeOf<FileAnswer>().toEqualTypeOf<{
      body: ReadableStream<Uint8Array>;
      fileName: string | null;
      size: number | null;
      contentType: string | null;
    }>();
  });

  it('is what every file-answering method resolves to', () => {
    const id = 'd1';
    const number = '2';
    expectTypeOf(ps.documents.download({ path: { id } })).resolves.toEqualTypeOf<FileAnswer>();
    expectTypeOf(ps.documents.preview({ path: { id } })).resolves.toEqualTypeOf<FileAnswer>();
    expectTypeOf(
      ps.versions.download({ path: { id, number } }),
    ).resolves.toEqualTypeOf<FileAnswer>();
    expectTypeOf(
      ps.versions.preview({ path: { id, number } }),
    ).resolves.toEqualTypeOf<FileAnswer>();
    expectTypeOf(
      ps.versions.getThumbnail({ path: { id, number } }),
    ).resolves.toEqualTypeOf<FileAnswer>();
    expectTypeOf(
      ps.organization.getLogo({ path: { logoId: 'l1' } }),
    ).resolves.toEqualTypeOf<FileAnswer>();
  });

  it('is what ps.request resolves to for a file route', () => {
    expectTypeOf(
      ps.request('GET /api/v1/documents/{id}/download', { path: { id: 'd1' } }),
    ).resolves.toEqualTypeOf<FileAnswer>();
    expectTypeOf<Answer<'GET /api/v1/organization/logo/{logoId}'>>().toEqualTypeOf<FileAnswer>();
    expectTypeOf<'GET /api/v1/documents/{id}/preview'>().toExtend<Route>();
  });

  it('takes the same path as any call', () => {
    // @ts-expect-error: the document id is missing
    void ps.documents.download({ path: {} });
    // @ts-expect-error: a version download needs its number too
    void ps.versions.download({ path: { id: 'd1' } });
  });

  it('leaves JSON answers as they are', () => {
    expectTypeOf(ps.documents.get({ path: { id: 'd1' } })).resolves.not.toEqualTypeOf<FileAnswer>();
  });
});
