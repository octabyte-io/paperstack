// The field value rules a plugin author imports from the SDK's main entry are the api's own: the
// same rule objects from the document rules package, answering the same for each type.
import * as documentRules from '@paperstack/document-rules';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import { chosenOptionRule, valueRules, yesNoRule } from './index.js';

/** The value a rule saves, or the messages refusing it. */
function answerOf(rule: z.ZodType, sent: unknown): { save: unknown } | { refused: string[] } {
  const answer = rule.safeParse(sent);
  return answer.success
    ? { save: answer.data }
    : { refused: answer.error.issues.map(({ message }) => message) };
}

describe('the field value rules', () => {
  it('are the document rules package’s own, unchanged', () => {
    expect(valueRules).toBe(documentRules.valueRules);
    expect(yesNoRule).toBe(documentRules.yesNoRule);
    expect(chosenOptionRule).toBe(documentRules.chosenOptionRule);
  });

  it.each([
    ['text', ' Acme Ltd ', 'Acme Ltd', 'Acme\nLtd', 'Must be one line of text.'],
    ['number', ' 01234.50 ', '1234.50', '1.23456', 'Use at most 4 decimal places.'],
    ['date', '2026-03-12', '2026-03-12', '2026-02-30', 'Enter a date like 2026-03-12.'],
    [
      'date_time',
      '2026-03-12T10:30+01:00',
      '2026-03-12T09:30:00.000Z',
      '2026-03-12T09:30:15Z',
      'Times are saved to the minute; leave out seconds.',
    ],
    [
      'link',
      'acme.com',
      'https://acme.com',
      42,
      'Enter a web address starting with http:// or https://, like https://example.com.',
    ],
  ] as const)('read a %s value as the api does', (type, accepted, saved, refused, message) => {
    expect(answerOf(valueRules[type], accepted)).toEqual({ save: saved });
    expect(answerOf(valueRules[type], refused)).toEqual({ refused: [message] });
  });

  it('read a yes/no value as the api does', () => {
    expect(answerOf(yesNoRule, false)).toEqual({ save: false });
    expect(answerOf(yesNoRule, 'yes')).toEqual({ refused: ['Choose yes or no.'] });
  });

  it('read a chosen option as the api does', () => {
    expect(answerOf(chosenOptionRule, 'option-1')).toEqual({ save: 'option-1' });
    expect(answerOf(chosenOptionRule, 7)).toMatchObject({ refused: [expect.any(String)] });
  });
});
