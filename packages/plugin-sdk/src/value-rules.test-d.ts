// Type tests: the value rules' types, written out in the SDK, stay the document rules package's.
import type * as documentRules from '@paperstack/document-rules';
import { describe, expectTypeOf, it } from 'vitest';

import { type TextValueType, valueRules } from './index.js';

describe('the field value rules’ types', () => {
  it('name the same text value types as the api’s rules', () => {
    expectTypeOf<TextValueType>().toEqualTypeOf<documentRules.TextValueType>();
    expectTypeOf(valueRules).toEqualTypeOf<typeof documentRules.valueRules>();
  });
});
