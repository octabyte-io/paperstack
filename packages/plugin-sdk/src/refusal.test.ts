import { PaperStackError } from '@octabyte-io/paperstack-api-client';
import { describe, expect, it } from 'vitest';

import { refusalOf } from './index.js';

/** A refusal as the api-client throws it. */
const refused = (status: number, code: string, detail: string) =>
  new PaperStackError({ type: 'about:blank', title: code, status, code, detail }, new Headers());

describe('refusalOf', () => {
  it('reads the status, code and words of a call PaperStack refused', () => {
    expect(refusalOf(refused(404, 'document_not_found', 'No such document.'))).toEqual({
      status: 404,
      code: 'document_not_found',
      detail: 'No such document.',
    });
  });

  it('reads a refusal made by another copy of the api-client, by its name and fields', () => {
    const copy = Object.assign(new Error('insufficient_scope: Needs documents:write.'), {
      name: 'PaperStackError',
      status: 403,
      code: 'insufficient_scope',
      detail: 'Needs documents:write.',
    });

    expect(refusalOf(copy)).toEqual({
      status: 403,
      code: 'insufficient_scope',
      detail: 'Needs documents:write.',
    });
  });

  it('is undefined for anything PaperStack did not refuse', () => {
    expect(refusalOf(new Error('socket hang up'))).toBeUndefined();
    expect(refusalOf(Object.assign(new Error('odd'), { name: 'PaperStackError' }))).toBeUndefined();
    expect(refusalOf('a string')).toBeUndefined();
  });
});
