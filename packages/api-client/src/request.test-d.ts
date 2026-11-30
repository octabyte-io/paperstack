// Type tests: what `ps.request` accepts and answers, checked by the TypeScript compiler.
import { describe, expectTypeOf, it } from 'vitest';

import { PaperStack, type Answer, type Route } from './index.js';
import type { components, operations } from './operations.gen.js';

type Schemas = components['schemas'];

const ps = new PaperStack({ url: 'https://dms.example.com', token: 'pst_example' });

describe('ps.request types', () => {
  it("resolves to the route's answer type, and to undefined for a call with no answer body", () => {
    expectTypeOf(ps.request('GET /api/v1/me')).resolves.toEqualTypeOf<
      operations['getMe']['responses'][200]['content']['application/json']
    >();
    expectTypeOf(
      ps.request('GET /api/v1/documents/{id}', { path: { id: 'd1' } }),
    ).resolves.toEqualTypeOf<Schemas['Document']>();
    expectTypeOf(ps.request('GET /api/v1/tags')).resolves.toEqualTypeOf<Schemas['TagPage']>();
    expectTypeOf(
      ps.request('DELETE /api/v1/tags/{id}', { path: { id: 't1' } }),
    ).resolves.toEqualTypeOf<undefined>();
    expectTypeOf<Answer<'POST /api/v1/tags'>>().toEqualTypeOf<Schemas['Tag']>();
  });

  it('needs every path value, typed as the document says', () => {
    // @ts-expect-error: the path is missing
    void ps.request('GET /api/v1/documents/{id}');
    // @ts-expect-error: the path value is missing
    void ps.request('GET /api/v1/documents/{id}', { path: {} });
    // @ts-expect-error: the path value is a number, not a string
    void ps.request('GET /api/v1/documents/{id}', { path: { id: 1 } });
    // @ts-expect-error: one of two path values is missing
    void ps.request('PUT /api/v1/documents/{id}/tags/{tagId}', { path: { id: 'd1' } });
  });

  it('refuses an unknown query field, a wrongly typed one, and a query where none is taken', () => {
    void ps.request('GET /api/v1/documents', { query: { folder: 'f1', tag: ['t1'], limit: 10 } });
    // @ts-expect-error: the documents list has no `folders` query field
    void ps.request('GET /api/v1/documents', { query: { folders: 'f1' } });
    // @ts-expect-error: `limit` is a number
    void ps.request('GET /api/v1/documents', { query: { limit: '10' } });
    // @ts-expect-error: the search needs its `q`
    void ps.request('GET /api/v1/search', { query: {} });
    // @ts-expect-error: `GET /api/v1/me` takes no query
    void ps.request('GET /api/v1/me', { query: { limit: 1 } });
  });

  it('needs the body the document describes, typed as it says', () => {
    void ps.request('POST /api/v1/tags', { body: { name: 'Paid', color: 'green' } });
    // @ts-expect-error: the body is missing
    void ps.request('POST /api/v1/tags');
    // @ts-expect-error: `name` is a string
    void ps.request('POST /api/v1/tags', { body: { name: 1 } });
    // @ts-expect-error: `colour` is not a field of a new tag
    void ps.request('POST /api/v1/tags', { body: { name: 'Paid', colour: 'green' } });
    // @ts-expect-error: `GET /api/v1/tags` takes no body
    void ps.request('GET /api/v1/tags', { body: { name: 'Paid' } });
  });

  it('reaches public routes only', () => {
    expectTypeOf<'GET /api/v1/me'>().toExtend<Route>();
    // @ts-expect-error: signing in is an internal endpoint
    void ps.request('POST /api/v1/sessions', { body: { email: 'a@example.com', password: 'x' } });
    // @ts-expect-error: making an access token is an internal endpoint
    void ps.request('POST /api/v1/access-tokens');
    // @ts-expect-error: not a route at all
    void ps.request('GET /api/v1/nowhere');
  });

  it('takes a signal as the last argument', () => {
    void ps.request('GET /api/v1/me', {}, { signal: AbortSignal.timeout(1000) });
    // @ts-expect-error: `timeout` is not a call option
    void ps.request('GET /api/v1/me', {}, { timeout: 1000 });
  });
});
