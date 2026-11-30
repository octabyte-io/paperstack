// Type tests: what the resource methods accept and answer, checked by the TypeScript compiler.
import { describe, expectTypeOf, it } from 'vitest';

import { PaperStack, type Answer } from './index.js';
import type { components } from './operations.gen.js';

type Schemas = components['schemas'];

const ps = new PaperStack({ url: 'https://dms.example.com', token: 'pst_example' });

describe('resource method types', () => {
  it('has a method per public endpoint, grouped by area', () => {
    expectTypeOf(ps.documents.list).toBeFunction();
    expectTypeOf(ps.documents.addTag).toBeFunction();
    expectTypeOf(ps.auditLog.list).toBeFunction();
    expectTypeOf(ps.versions.restore).toBeFunction();
    expectTypeOf(ps.team.listUsers).toBeFunction();
    expectTypeOf(ps.me.get).toBeFunction();
    expectTypeOf(ps.search.documents).toBeFunction();
  });

  it('has no misspelled method or area', () => {
    // `.not.toHaveProperty` checks nothing in type tests, so look for the names among the keys.
    expectTypeOf<Extract<keyof typeof ps.documents, 'lists' | 'listDocuments'>>().toBeNever();
    expectTypeOf<Extract<keyof typeof ps, 'document' | 'auditlog'>>().toBeNever();
    expectTypeOf<Extract<keyof typeof ps.search, 'searchDocuments'>>().toBeNever();
    // @ts-expect-error: there is no `ps.documents.lists`
    expectTypeOf(ps.documents).toHaveProperty('lists');
    // @ts-expect-error: the area is `auditLog`
    expectTypeOf(ps).toHaveProperty('auditlog');
  });

  it('resolves each method to its answer type', () => {
    expectTypeOf(ps.documents.list()).resolves.toEqualTypeOf<Answer<'GET /api/v1/documents'>>();
    expectTypeOf(ps.documents.get({ path: { id: 'd1' } })).resolves.toEqualTypeOf<
      Schemas['Document']
    >();
    expectTypeOf(ps.tags.list()).resolves.toEqualTypeOf<Schemas['TagPage']>();
    expectTypeOf(ps.tags.create({ body: { name: 'Paid' } })).resolves.toEqualTypeOf<
      Schemas['Tag']
    >();
    expectTypeOf(ps.documents.addTag({ path: { id: 'd1', tagId: 't1' } })).resolves.toEqualTypeOf<
      Schemas['Document']
    >();
    expectTypeOf(ps.tags.delete({ path: { id: 't1' } })).resolves.toEqualTypeOf<undefined>();
    expectTypeOf(ps.search.documents({ query: { q: 'invoice' } })).resolves.toEqualTypeOf<
      Answer<'GET /api/v1/search'>
    >();
  });

  it('needs every path value, typed as the document says', () => {
    // @ts-expect-error: the path is missing
    void ps.documents.get();
    // @ts-expect-error: the path value is a number, not a string
    void ps.documents.get({ path: { id: 1 } });
    // @ts-expect-error: one of two path values is missing
    void ps.documents.addTag({ path: { id: 'd1' } });
  });

  it('refuses an unknown or wrongly typed query field', () => {
    void ps.documents.list({ query: { folder: 'f1', tag: ['t1'], limit: 10 } });
    // @ts-expect-error: the documents list has no `folders` query field
    void ps.documents.list({ query: { folders: 'f1' } });
    // @ts-expect-error: `limit` is a number
    void ps.auditLog.list({ query: { limit: '10' } });
    // @ts-expect-error: `GET /api/v1/me` takes no query
    void ps.me.get({ query: { limit: 1 } });
  });

  it('needs the body the document describes, as `{ body }`, not flattened', () => {
    void ps.tags.update({ path: { id: 't1' }, body: { color: 'green' } });
    // @ts-expect-error: the body is missing
    void ps.tags.create();
    // @ts-expect-error: `name` is a string
    void ps.tags.create({ body: { name: 1 } });
    // @ts-expect-error: the body's fields go inside `body`
    void ps.tags.create({ name: 'Paid' });
  });

  it('takes a signal as the last argument', () => {
    void ps.me.get({}, { signal: AbortSignal.timeout(1000) });
    // @ts-expect-error: `timeout` is not a call option
    void ps.me.get({}, { timeout: 1000 });
  });
});
