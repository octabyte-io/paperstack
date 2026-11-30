// Type tests: what `ps.paginate` and `ps.paginate.pages` accept and give, checked by the TypeScript compiler.
import { describe, expectTypeOf, it } from 'vitest';

import { PaperStack } from './index.js';
import type { components } from './operations.gen.js';

type Schemas = components['schemas'];

const ps = new PaperStack({ url: 'https://dms.example.com', token: 'pst_example' });

describe('ps.paginate types', () => {
  it("gives the method's item type", () => {
    expectTypeOf(ps.paginate(ps.documents.list)).toEqualTypeOf<
      AsyncGenerator<Schemas['DocumentPage']['items'][number], void, undefined>
    >();
    expectTypeOf(ps.paginate(ps.tags.list, { query: { sort: 'newest' } })).toEqualTypeOf<
      AsyncGenerator<Schemas['TagPage']['items'][number], void, undefined>
    >();
    expectTypeOf(ps.paginate(ps.folders.list)).toEqualTypeOf<
      AsyncGenerator<Schemas['FolderList']['items'][number], void, undefined>
    >();
  });

  it("gives whole pages of the method's items with .pages", () => {
    expectTypeOf(ps.paginate.pages(ps.documents.list)).toEqualTypeOf<
      AsyncGenerator<Schemas['DocumentPage']['items'], void, undefined>
    >();
    expectTypeOf(ps.paginate.pages(ps.fields.list)).toEqualTypeOf<
      AsyncGenerator<Schemas['FieldList']['items'], void, undefined>
    >();
  });

  it("takes the method's own arguments, and a signal", () => {
    void ps.paginate(ps.documents.list, { query: { folder: 'f1', limit: 20, cursor: 'c1' } });
    void ps.paginate(ps.versions.list, { path: { id: 'd1' } }, { signal: AbortSignal.abort() });
    // @ts-expect-error: the documents list has no `folders` query field
    void ps.paginate(ps.documents.list, { query: { folders: 'f1' } });
    // @ts-expect-error: the versions list needs its path
    void ps.paginate.pages(ps.versions.list);
    // @ts-expect-error: `timeout` is not a call option
    void ps.paginate(ps.documents.list, {}, { timeout: 1000 });
  });

  it("refuses a method that doesn't page", () => {
    // @ts-expect-error: a document is not a page
    void ps.paginate(ps.documents.get, { path: { id: 'd1' } });
    // @ts-expect-error: deleting a tag answers nothing
    void ps.paginate.pages(ps.tags.delete, { path: { id: 't1' } });
    // @ts-expect-error: `me` is not a page
    void ps.paginate(ps.me.get);
  });
});
