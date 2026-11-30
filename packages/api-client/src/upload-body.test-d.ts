// Type tests: an upload's `file` is a `File`, so the server always gets the file's name and size.
import { describe, expectTypeOf, it } from 'vitest';

import { PaperStack } from './index.js';
import type { components } from './operations.gen.js';

type Schemas = components['schemas'];

const ps = new PaperStack({ url: 'https://dms.example.com', token: 'pst_example' });
const file = new File(['%PDF-1.7'], 'Invoice March.pdf', { type: 'application/pdf' });

describe('upload types', () => {
  it('uploads a document and adds a version from a File, resolving to the uploaded document', () => {
    expectTypeOf(
      ps.documents.upload({ query: { folder: 'f1' }, body: { file } }),
    ).resolves.toEqualTypeOf<Schemas['UploadedDocument']>();
    expectTypeOf(
      ps.versions.add({ path: { id: 'd1' }, body: { changeNote: 'Signed', file } }),
    ).resolves.toEqualTypeOf<Schemas['UploadedDocument']>();
    void ps.request('POST /api/v1/documents', { body: { file } });
  });

  it('refuses a plain Blob, a stream or bytes as the file', () => {
    const blob = new Blob(['%PDF-1.7']);
    // @ts-expect-error: a Blob has no name
    void ps.documents.upload({ body: { file: blob } });
    // @ts-expect-error: a raw stream has no name or size
    void ps.documents.upload({ body: { file: blob.stream() } });
    // @ts-expect-error: a string is not a file
    void ps.versions.add({ path: { id: 'd1' }, body: { file: '%PDF-1.7' } });
    // @ts-expect-error: the file is missing
    void ps.documents.upload({ body: {} });
    // @ts-expect-error: the Change note is text
    void ps.versions.add({ path: { id: 'd1' }, body: { changeNote: 1, file } });
  });
});
