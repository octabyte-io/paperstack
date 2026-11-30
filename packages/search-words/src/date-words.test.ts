import { describe, expect, it } from 'vitest';
import { clearDates, readDate, setDate } from './date-words.js';

describe('reading the tick of the Date menu', () => {
  it.each([
    ['after:2026-09-14', { key: 'after', day: '2026-09-14' }],
    ['invoice before:2026-10-01', { key: 'before', day: '2026-10-01' }],
    ['on:2026-10-03 invoice', { key: 'on', day: '2026-10-03' }],
    ['AFTER:2026-09-14', { key: 'after', day: '2026-09-14' }],
    ['On:2026-10-03', { key: 'on', day: '2026-10-03' }],
    ['after:"2026-09-14"', { key: 'after', day: '2026-09-14' }],
    ['tag:paid after:2026-09-14 type:pdf', { key: 'after', day: '2026-09-14' }],
  ])('ticks %s as %j', (text, ticked) => {
    expect(readDate(text)).toEqual({ ticked, onlyInBox: false, holdsAny: true });
  });

  it.each([
    ['after:2026-01-01..2026-02-01', 'a range'],
    ['on:2026-01..2026-02', 'a range of months'],
    ['after:2026-09', 'a month'],
    ['after:2026', 'a year'],
    ['-after:2026-09-14', 'a "not" word'],
    ['on:=2026-10-03', 'another operator'],
    ['after:>2026-10-03', 'a comparison'],
    ['after:2026-02-30', 'a day no calendar has'],
    ['after:0999-01-01', 'a year before 1000'],
    ['after:2026-9-14', 'a day not written in full'],
    ['after:2026-09-14,2026-09-15', 'a comma list'],
    ['after:', 'no value'],
    ['after:"2026-09-14', 'an unclosed quote'],
    ['after:yesterday', 'a word that is no date'],
    ['after:2026-09-14 before:2026-10-01', 'two date words'],
    ['on:2026-10-03 on:2026-10-04', 'two date words of one key'],
    ['after:2026-09-14 -before:2026-10-01', 'a date word beside one it cannot draw'],
  ])('never ticks %s (%s) and says it is only in the box', (text) => {
    expect(readDate(text)).toEqual({ ticked: undefined, onlyInBox: true, holdsAny: true });
  });

  it.each([
    ['invoice', 'free words alone'],
    ['"after":2026-09-14', 'a quoted key, which names a field'],
    ['tag:paid type:pdf', 'other keys'],
    ['has:after', 'has: naming a field'],
    ['"after:2026-09-14"', 'a quoted free word'],
    ['', 'nothing'],
  ])('finds no date word in %s (%s)', (text) => {
    expect(readDate(text)).toEqual({ ticked: undefined, onlyInBox: false, holdsAny: false });
  });
});

describe('setting the date', () => {
  it.each<[string, string, string]>([
    ['', 'after', 'after:2026-09-14'],
    ['invoice', 'after', 'invoice after:2026-09-14'],
    ['invoice   ', 'on', 'invoice on:2026-09-14'],
    ['invoice "annual rep', 'before', 'invoice "annual rep" before:2026-09-14'],
  ])('adds to %j a day %s at the end: %j', (text, key, written) => {
    expect(setDate(text, { key: key as 'after', day: '2026-09-14' })).toBe(written);
  });

  it.each<[string, string, string]>([
    ['after:2026-01-01 invoice', 'before', 'before:2026-09-14 invoice'],
    ['invoice  ON:2026-01-01  acme', 'after', 'invoice  after:2026-09-14  acme'],
    ['invoice after:"2026-01-01"tag:paid', 'on', 'invoice on:2026-09-14 tag:paid'],
    ['x after:2026-01-01 y before:2026-02-01 z', 'on', 'x on:2026-09-14 y z'],
  ])('replaces in %j the date word where it sits with %s: %j', (text, key, written) => {
    expect(setDate(text, { key: key as 'after', day: '2026-09-14' })).toBe(written);
  });

  it.each<[string, string]>([
    ['invoice after:2026-01-01..2026-02-01', 'invoice after:2026-01-01..2026-02-01 on:2026-09-14'],
    ['-after:2026-01-01 invoice', '-after:2026-01-01 invoice on:2026-09-14'],
    ['after:2026-01 invoice', 'after:2026-01 invoice on:2026-09-14'],
  ])('leaves a date word it cannot draw in %j as typed: %j', (text, written) => {
    expect(setDate(text, { key: 'on', day: '2026-09-14' })).toBe(written);
  });

  it('writes the same day again unchanged in place', () => {
    expect(setDate('invoice AFTER:2026-09-14 acme', { key: 'after', day: '2026-09-14' })).toBe(
      'invoice after:2026-09-14 acme',
    );
  });

  it.each<[string, string]>([
    ['after:2026-09-14', ''],
    ['invoice after:2026-09-14 acme', 'invoice acme'],
    ['invoice before:2026-09-14', 'invoice'],
    ['on:2026-09-14 after:2026-01-01 invoice', 'invoice'],
    ['invoice on:2026-01..2026-02', 'invoice on:2026-01..2026-02'],
    ['invoice', 'invoice'],
  ])('removes from %j for "Any time" every date word it draws: %j', (text, written) => {
    expect(setDate(text, undefined)).toBe(written);
  });

  it.each(['after', 'before', 'on'] as const)(
    'reads a written %s: word back as its tick',
    (key) => {
      const written = setDate('invoice tag:paid', { key, day: '2026-02-28' });

      expect(readDate(written).ticked).toEqual({ key, day: '2026-02-28' });
    },
  );
});

describe("the Date menu's Clear", () => {
  it.each<[string, string]>([
    ['invoice after:2026-09-14 acme', 'invoice acme'],
    ['-after:2026-09-14 on:2026-01..2026-02 BEFORE:x tag:paid', 'tag:paid'],
    ['"after":2026-09-14 invoice', '"after":2026-09-14 invoice'],
  ])('clears from %j every date word, ones it cannot draw too: %j', (text, written) => {
    expect(clearDates(text)).toBe(written);
  });
});
