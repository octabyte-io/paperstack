import { describe, expect, it } from 'vitest';
import {
  readSearchWords,
  replaceSearchWord,
  valuesOf,
  type FreeWord,
  type KeyWord,
  type SearchWord,
  type SearchWordOperator,
} from './search-words.js';

/** A free word read from `start` to `end`, plain and not negated unless `extra` says so. */
const word = (
  text: string,
  start: number,
  end: number,
  extra: Partial<Pick<FreeWord, 'quoted' | 'negated' | 'unclosed'>> = {},
): FreeWord => ({ kind: 'word', text, quoted: false, negated: false, start, end, ...extra });

/** A key word read from `start` to `end`, unquoted and not negated unless `extra` says so. */
const term = (
  key: string,
  op: SearchWordOperator,
  value: string,
  start: number,
  end: number,
  extra: Partial<Pick<KeyWord, 'keyQuoted' | 'valueQuoted' | 'negated' | 'unclosed'>> = {},
): object => ({
  kind: 'key',
  key,
  keyQuoted: false,
  op,
  value,
  valueQuoted: false,
  negated: false,
  start,
  end,
  ...extra,
});

/** What a word holds besides where its key and values sit (those are checked apart, below). */
const placeNames = new Set(['values', 'keyEnd', 'valueStart']);
const shapeOf = (word: SearchWord): object =>
  Object.fromEntries(Object.entries(word).filter(([name]) => !placeNames.has(name)));

describe('reading search words', () => {
  it.each<[string, object[]]>([
    // Plain words and key words, in the order typed.
    ['invoice', [word('invoice', 0, 7)]],
    ['invoice customer:acme', [word('invoice', 0, 7), term('customer', ':', 'acme', 8, 21)]],
    ['  tag:paid   2024  ', [term('tag', ':', 'paid', 2, 10), word('2024', 13, 17)]],
    ['a\tb\nc', [word('a', 0, 1), word('b', 2, 3), word('c', 4, 5)]],
    ['Customer:Acme', [term('Customer', ':', 'Acme', 0, 13)]],
    ['Échéance:2024', [term('Échéance', ':', '2024', 0, 13)]],
    ['customer:', [term('customer', ':', '', 0, 9)]],
    ['a OR (b', [word('a', 0, 1), word('OR', 2, 4), word('(b', 5, 7)]],
    // Only the first colon splits key from value.
    ['note:a:b:c', [term('note', ':', 'a:b:c', 0, 10)]],
    ['site:https://acme.com/x', [term('site', ':', 'https://acme.com/x', 0, 23)]],
    // Times, ratios and links stay free words.
    ['10:30', [word('10:30', 0, 5)]],
    ['3:1', [word('3:1', 0, 3)]],
    ['https://acme.com/x', [word('https://acme.com/x', 0, 18)]],
    ['-https://acme.com', [word('https://acme.com', 0, 17, { negated: true })]],
    [':acme', [word(':acme', 0, 5)]],
    ['_x:y', [word('_x:y', 0, 4)]],
    // Each operator.
    ['customer:=acme', [term('customer', '=', 'acme', 0, 14)]],
    ['amount:>100', [term('amount', '>', '100', 0, 11)]],
    ['amount:>=100', [term('amount', '>=', '100', 0, 12)]],
    ['amount:<100', [term('amount', '<', '100', 0, 11)]],
    ['amount:<=99.50', [term('amount', '<=', '99.50', 0, 14)]],
    ['amount:>', [term('amount', '>', '', 0, 8)]],
    ['amount:>=-20', [term('amount', '>=', '-20', 0, 12)]],
    ['amount:=>5', [term('amount', '=', '>5', 0, 10)]],
    // Comma lists and ranges stay inside the value.
    ['tag:paid,overdue', [term('tag', ':', 'paid,overdue', 0, 16)]],
    ['tag:paid, overdue', [term('tag', ':', 'paid,', 0, 9), word('overdue', 10, 17)]],
    ['amount:100..500', [term('amount', ':', '100..500', 0, 15)]],
    ['amount:100..*', [term('amount', ':', '100..*', 0, 13)]],
    ['on:*..2024-03', [term('on', ':', '*..2024-03', 0, 13)]],
  ])('reads %j', (typed, words) => {
    expect(readSearchWords(typed).map(shapeOf)).toEqual(words);
  });

  it.each<[string, object[]]>([
    // Quoted values, with \" and \\ read inside.
    ['customer:"Acme, Inc"', [term('customer', ':', 'Acme, Inc', 0, 20, { valueQuoted: true })]],
    ['note:"say \\"hi\\""', [term('note', ':', 'say "hi"', 0, 17, { valueQuoted: true })]],
    ['path:"C:\\\\docs"', [term('path', ':', 'C:\\docs', 0, 15, { valueQuoted: true })]],
    ['note:"a\\b"', [term('note', ':', 'a\\b', 0, 10, { valueQuoted: true })]],
    ['customer:=""', [term('customer', '=', '', 0, 12, { valueQuoted: true })]],
    ['amount:>"5"', [term('amount', '>', '5', 0, 11, { valueQuoted: true })]],
    // Quoted keys are key words; quoted free words are always free words.
    [
      '"Invoice Number":INV-2041',
      [term('Invoice Number', ':', 'INV-2041', 0, 25, { keyQuoted: true })],
    ],
    ['"10":30', [term('10', ':', '30', 0, 7, { keyQuoted: true })]],
    ['"Type":"a b"', [term('Type', ':', 'a b', 0, 12, { keyQuoted: true, valueQuoted: true })]],
    ['"annual report"', [word('annual report', 0, 15, { quoted: true })]],
    ['"re:budget"', [word('re:budget', 0, 11, { quoted: true })]],
    ['"custmer:acme" x', [word('custmer:acme', 0, 14, { quoted: true }), word('x', 15, 16)]],
    ['"say \\"hi\\""', [word('say "hi"', 0, 12, { quoted: true })]],
    ['"":x', [word('', 0, 2, { quoted: true }), word(':x', 2, 4)]],
    ['"a"b', [word('a', 0, 3, { quoted: true }), word('b', 3, 4)]],
    ['"a"://x', [word('a', 0, 3, { quoted: true }), word('://x', 3, 7)]],
    ['a"b:c', [word('a"b:c', 0, 5)]],
  ])('reads quotes in %j', (typed, words) => {
    expect(readSearchWords(typed).map(shapeOf)).toEqual(words);
  });

  it.each<[string, object[]]>([
    // A leading - negates; a - inside a word is a letter.
    ['-invoice', [word('invoice', 0, 8, { negated: true })]],
    ['e-mail', [word('e-mail', 0, 6)]],
    [
      'invoice -tag:paid',
      [word('invoice', 0, 7), term('tag', ':', 'paid', 8, 17, { negated: true })],
    ],
    ['-"annual report"', [word('annual report', 0, 16, { quoted: true, negated: true })]],
    [
      '-"Invoice Number":5',
      [term('Invoice Number', ':', '5', 0, 19, { keyQuoted: true, negated: true })],
    ],
    ['e-mail:x', [term('e-mail', ':', 'x', 0, 8)]],
    ['--x', [word('-x', 0, 3, { negated: true })]],
    ['-10:30', [word('10:30', 0, 6, { negated: true })]],
    ['- x', [word('-', 0, 1), word('x', 2, 3)]],
    ['x -', [word('x', 0, 1), word('-', 2, 3)]],
    ['amount:-20', [term('amount', ':', '-20', 0, 10)]],
  ])('reads the - in %j', (typed, words) => {
    expect(readSearchWords(typed).map(shapeOf)).toEqual(words);
  });

  it.each<[string, object[]]>([
    // An unclosed quote runs to the end of the text.
    ['"net 30', [word('net 30', 0, 7, { quoted: true, unclosed: true })]],
    ['a "net 30', [word('a', 0, 1), word('net 30', 2, 9, { quoted: true, unclosed: true })]],
    [
      'customer:"Acme Inc tag:paid',
      [term('customer', ':', 'Acme Inc tag:paid', 0, 27, { valueQuoted: true, unclosed: true })],
    ],
    ['"Invoice Num:5', [word('Invoice Num:5', 0, 14, { quoted: true, unclosed: true })]],
    ['-"x', [word('x', 0, 3, { quoted: true, negated: true, unclosed: true })]],
    ['"', [word('', 0, 1, { quoted: true, unclosed: true })]],
    ['"a\\', [word('a\\', 0, 3, { quoted: true, unclosed: true })]],
    ['"a\\"', [word('a"', 0, 4, { quoted: true, unclosed: true })]],
  ])('reads the unclosed quote in %j', (typed, words) => {
    expect(readSearchWords(typed).map(shapeOf)).toEqual(words);
  });

  it('gives every word the exact start and end of its text', () => {
    const typed = 'invoice -tag:paid "net 30" "Due date":>=2024-01 10:30 e-mail';
    expect(readSearchWords(typed).map(({ start, end }) => typed.slice(start, end))).toEqual([
      'invoice',
      '-tag:paid',
      '"net 30"',
      '"Due date":>=2024-01',
      '10:30',
      'e-mail',
    ]);
  });

  it.each([
    '',
    '   ',
    '"',
    '""',
    '"""',
    '""""""',
    '-',
    '---',
    '- - -',
    ':',
    '::::',
    ':'.repeat(300),
    'a'.concat(':'.repeat(299)),
    '-'.concat(':'.repeat(299)),
    '"'.concat(':'.repeat(299)),
    '\\',
    '"\\',
    '- -- tag: :x',
    'tag:"',
    'tag:-',
    'amount:>=',
    '😀',
    '😀:😀 -😀 "😀',
    'tag:😀,😀..*',
    '\u00a0\u2003x\u00a0',
  ])('never fails on %j, and its words cover the text in order', (typed) => {
    const words = readSearchWords(typed);
    let after = 0;
    for (const { start, end } of words) {
      expect(start).toBeGreaterThanOrEqual(after);
      expect(end).toBeGreaterThan(start);
      after = end;
    }
    expect(after).toBeLessThanOrEqual(typed.length);
    expect(typed.slice(after).trim()).toBe('');
  });
});

describe('reading the values of a key word', () => {
  /** The one key word `typed` reads as. */
  function keyWordOf(typed: string): KeyWord {
    const words = readSearchWords(typed);
    expect(words).toHaveLength(1);
    const [word] = words;
    if (word?.kind !== 'key') throw new Error(`${typed} is not one key word`);
    return word;
  }

  it.each<[string, [text: string, typed: string][]]>([
    ['tag:paid', [['paid', 'paid']]],
    [
      'tag:paid,overdue',
      [
        ['paid', 'paid'],
        ['overdue', 'overdue'],
      ],
    ],
    ['customer:"Acme, Inc"', [['Acme, Inc', '"Acme, Inc"']]],
    [
      'by:me,"Sara Khan"',
      [
        ['me', 'me'],
        ['Sara Khan', '"Sara Khan"'],
      ],
    ],
    [
      'key:a,"b c",d',
      [
        ['a', 'a'],
        ['b c', '"b c"'],
        ['d', 'd'],
      ],
    ],
    [
      '-"Stage":"In review",open',
      [
        ['In review', '"In review"'],
        ['open', 'open'],
      ],
    ],
    [
      'tag:"say \\"hi\\"",x',
      [
        ['say "hi"', '"say \\"hi\\""'],
        ['x', 'x'],
      ],
    ],
    [
      'tag:" paid ",,x,',
      [
        ['paid', '" paid "'],
        ['x', 'x'],
      ],
    ],
    ['tag:a"b', [['a"b', 'a"b']]],
    ['amount:>=100', [['100', '100']]],
    ['customer:', []],
    ['customer:=""', []],
  ])('reads %j into its values', (typed, values) => {
    const word = keyWordOf(typed);
    expect(word.values.map(({ text, start, end }) => [text, typed.slice(start, end)])).toEqual(
      values,
    );
    expect(valuesOf(word)).toEqual(values.map(([text]) => text));
  });

  it.each<[string, string, string, boolean]>([
    // A list with a quoted item keeps its quotes in the value; one quoted value doesn't.
    ['by:me,"Sara Khan"', ':', 'me,"Sara Khan"', false],
    ['tag:"a b",c', ':', '"a b",c', false],
    ['customer:"Acme, Inc"', ':', 'Acme, Inc', true],
    ['type:=pdf,"text/plain"', '=', 'pdf,"text/plain"', false],
  ])('keeps %j as one key word', (typed, op, value, valueQuoted) => {
    expect(keyWordOf(typed)).toMatchObject({ op, value, valueQuoted, start: 0, end: typed.length });
  });

  it('runs an unclosed quote in a list to the end of the text', () => {
    const word = keyWordOf('tag:a,"b c tag:x');
    expect(word).toMatchObject({ value: 'a,"b c tag:x', unclosed: true });
    expect(valuesOf(word)).toEqual(['a', 'b c tag:x']);
  });

  it('ends a quoted value that no comma follows at its closing quote', () => {
    expect(readSearchWords('tag:"a"b')).toMatchObject([
      { kind: 'key', value: 'a', end: 7 },
      { kind: 'word', text: 'b' },
    ]);
  });

  it.each<[string, string, string]>([
    ['tag:paid', 'tag', 'paid'],
    ['-tag:paid', '-tag', 'paid'],
    ['"Due date":>=2024-01', '"Due date"', '2024-01'],
    ['-"a\\"b":=x', '-"a\\"b"', 'x'],
    ['amount:', 'amount', ''],
  ])('says where the key of %j ends and its value starts', (typed, head, value) => {
    const word = keyWordOf(typed);
    expect(typed.slice(word.start, word.keyEnd)).toBe(head);
    expect(typed[word.keyEnd]).toBe(':');
    expect(typed.slice(word.valueStart, word.end)).toBe(value);
  });
});

describe('replacing one search word', () => {
  it.each([
    ['invoice custmer:acme  tag:paid', 8, 20, 'customer:acme', 'invoice customer:acme  tag:paid'],
    ['invoice  -tag:pais', 9, 18, '-tag:paid', 'invoice  -tag:paid'],
    ['by:sara x', 0, 7, 'by:sara@acme.com', 'by:sara@acme.com x'],
    ['type:contract', 0, 13, '"Type":contract', '"Type":contract'],
    [
      'a "x y" custmer:"Acme, Inc" é',
      8,
      27,
      'customer:"Acme, Inc"',
      'a "x y" customer:"Acme, Inc" é',
    ],
  ])('in %j, from %i to %i, by %j', (typed, start, end, replacement, fixed) => {
    expect(replaceSearchWord(typed, { start, end }, replacement)).toBe(fixed);
  });

  it('replaces a word at the place the reader gives it', () => {
    const typed = 'tag:pais  -tag:pais';
    const second = readSearchWords(typed)[1];
    expect(second).toBeDefined();
    expect(replaceSearchWord(typed, second ?? { start: 0, end: 0 }, '-tag:paid')).toBe(
      'tag:pais  -tag:paid',
    );
  });
});
