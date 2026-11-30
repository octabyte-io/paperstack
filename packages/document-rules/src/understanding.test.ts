// The document rules read on their own, with names given by hand: the api's own tests and the
// shared checks prove the rest against a real database and the plugin SDK's test environment.
import { describe, expect, it } from 'vitest';

import { type SearchNames, SearchWords, understandSearchWords, valueRules } from './index.js';

/** Lookups knowing one tag, Paid, and nothing else. */
const names: SearchNames = {
  tagNamed: (name) =>
    Promise.resolve(name.toLowerCase() === 'paid' ? { id: 'tag-1', name: 'Paid' } : undefined),
  tagNames: () => Promise.resolve(['Paid']),
  fieldNamed: () => Promise.resolve(undefined),
  fieldNames: () => Promise.resolve([]),
  optionNamed: () => Promise.resolve(undefined),
  optionNames: () => Promise.resolve([]),
  usersMatching: () => Promise.resolve([]),
  userNames: () => Promise.resolve([]),
};

const understood = (typed: string) =>
  understandSearchWords(SearchWords.parse(typed), { names, userId: null, timeZone: 'UTC' });

describe('the document rules', () => {
  it('read a key word into a plain condition with ids, through the names given', async () => {
    expect(await understood('invoice tag:PAID')).toMatchObject({
      words: [{ words: ['invoice'], quoted: false, negated: false }],
      conditions: [{ on: 'tags', kind: 'any', ids: ['tag-1'], not: false }],
    });
  });

  it('guess a misspelled name from the names given', async () => {
    expect(await understood('tag:piad')).toEqual({
      problems: [
        {
          word: 'tag:piad',
          start: 0,
          end: 8,
          kind: 'unknown_value',
          key: { kind: 'builtin', name: 'tag' },
          suggestion: 'tag:paid',
        },
      ],
    });
  });

  it('read a number value as plain decimal text, never rounded', () => {
    expect(valueRules.number.parse(' 01234.50 ')).toBe('1234.50');
    expect(valueRules.number.safeParse('1.23456').success).toBe(false);
  });
});
