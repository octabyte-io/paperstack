// Type tests: what a caught PaperStackError's `code` offers, checked by the TypeScript compiler.
import { describe, expectTypeOf, it } from 'vitest';

import { PaperStackError, type ErrorCode } from './index.js';
import type { components } from './operations.gen.js';

type Code = PaperStackError['code'];

describe('PaperStackError code type', () => {
  it('suggests the known codes, including the client-made unexpected_response', () => {
    expectTypeOf<'tag_not_found'>().toExtend<ErrorCode>();
    expectTypeOf<'invalid_token'>().toExtend<ErrorCode>();
    expectTypeOf<'unexpected_response'>().toExtend<ErrorCode>();
    expectTypeOf<ErrorCode>().toExtend<Code>();
    // @ts-expect-error: not a code PaperStack answers with
    expectTypeOf<'tag_not_fund'>().toExtend<ErrorCode>();
  });

  it('accepts a code a newer server may send', () => {
    expectTypeOf<'some_new_code'>().toExtend<Code>();
    expectTypeOf<Code>().toExtend<string>();
  });

  it('keeps extra problem members typed', () => {
    expectTypeOf<PaperStackError['problem']['tag']>().toEqualTypeOf<
      components['schemas']['Tag'] | undefined
    >();
  });
});
