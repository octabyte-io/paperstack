import { describe, expect, it } from 'vitest';
import {
  clearFilters,
  clearKey,
  keyWordCount,
  readTicks,
  tickValue,
  untickValue,
} from './filter-words.js';

/** The Tags menu's choices, as the tag list gives them. */
const tags = ['Paid', 'Tax', 'Needs review', 'Größe ✓', 'a,b', 'Say "hi"', 'back\\slash', '>5'].map(
  (name) => ({ name }),
);

/** The names of the tags `text` ticks in the Tags menu, and whether it has tag words it can't draw. */
function tagTicks(text: string) {
  const { ticked, onlyInBox, holdsAny } = readTicks(text, 'tag', tags);
  return { ticked: ticked.map(({ name }) => name), onlyInBox, holdsAny };
}

describe('reading the ticks of the Tags menu', () => {
  it.each<[string, string[]]>([
    ['tag:paid', ['Paid']],
    ['TAG:PAID', ['Paid']],
    ['Tag:pAiD', ['Paid']],
    ['invoice tag:paid', ['Paid']],
    ['tag:paid invoice tag:tax', ['Paid', 'Tax']],
    ['tag:tax tag:paid', ['Tax', 'Paid']],
    ['tag:paid tag:Paid', ['Paid']],
    ['tag:"needs review"', ['Needs review']],
    ['tag:"Größe ✓"', ['Größe ✓']],
    ['tag:"größe ✓"', ['Größe ✓']],
    ['tag:"a,b"', ['a,b']],
    ['tag:"Say \\"hi\\""', ['Say "hi"']],
    ['tag:back\\slash', ['back\\slash']],
    ['tag:">5"', ['>5']],
    ['tag:"paid"', ['Paid']],
  ])('ticks %s as %j', (text, ticked) => {
    expect(tagTicks(text).ticked).toEqual(ticked);
  });

  it.each([
    ['-tag:paid', 'a "not" word'],
    ['tag:paid,tax', 'a comma list'],
    ['tag:"Paid",tax', 'a comma list with a quoted name'],
    ['tag:=paid', 'another operator'],
    ['tag:>paid', 'a comparison'],
    ['tag:a..z', 'a range'],
    ['tag:unpaid', 'a name not in the choices'],
    ['tag:pai', 'a name only starting one in the choices'],
    ['tag:', 'no value'],
    ['tag:"needs review', 'an unclosed quote'],
    ['has:tag', 'has: on the key'],
    ['no:Tag', 'no: on the key'],
    ['-has:tag', 'a "not" has: on the key'],
  ])('never ticks %s (%s) and says it is only in the box', (text) => {
    expect(tagTicks(text)).toEqual({ ticked: [], onlyInBox: true, holdsAny: true });
  });

  it.each([
    ['invoice', 'free words alone'],
    ['tg:paid', 'a misspelled key'],
    ['"tag":paid', 'a quoted key, which names a field'],
    ['type:pdf by:me', 'other keys'],
    ['has:customer', 'has: on another key'],
    ['"tag:paid"', 'a quoted free word'],
    ['', 'nothing'],
  ])('finds no tag word in %s (%s)', (text) => {
    expect(tagTicks(text)).toEqual({ ticked: [], onlyInBox: false, holdsAny: false });
  });

  it('ticks what it can draw and says the rest is only in the box', () => {
    expect(tagTicks('tag:paid -tag:tax')).toEqual({
      ticked: ['Paid'],
      onlyInBox: true,
      holdsAny: true,
    });
  });

  it('says a key holds words when every one of them ticks', () => {
    expect(tagTicks('tag:paid')).toEqual({ ticked: ['Paid'], onlyInBox: false, holdsAny: true });
  });

  it('gives back the choices themselves, as the menu was handed them', () => {
    const paid = { name: 'Paid', id: 't1', color: 'green' };

    expect(readTicks('tag:PAID', 'tag', [paid]).ticked).toEqual([paid]);
  });
});

describe('ticking a tag', () => {
  it.each<[string, string, string]>([
    ['', 'Paid', 'tag:Paid'],
    ['invoice', 'Paid', 'invoice tag:Paid'],
    ['invoice   ', 'Paid', 'invoice tag:Paid'],
    ['invoice tag:Paid', 'Tax', 'invoice tag:Paid tag:Tax'],
    ['tag:Paid invoice', 'Tax', 'tag:Paid invoice tag:Tax'],
    ['-tag:paid', 'Paid', '-tag:paid tag:Paid'],
    ['tag:paid,tax', 'Tax', 'tag:paid,tax tag:Tax'],
    ['invoice', 'Needs review', 'invoice tag:"Needs review"'],
    ['invoice', 'Größe ✓', 'invoice tag:"Größe ✓"'],
    ['invoice', 'Größe', 'invoice tag:Größe'],
    ['invoice', 'a,b', 'invoice tag:"a,b"'],
    ['invoice', 'Say "hi"', 'invoice tag:"Say \\"hi\\""'],
    ['invoice', 'back\\slash', 'invoice tag:back\\slash'],
    ['invoice', 'back\\ slash', 'invoice tag:"back\\\\ slash"'],
    ['invoice', '>5', 'invoice tag:">5"'],
    ['invoice', '=x', 'invoice tag:"=x"'],
    ['Invoice  ACME', 'Paid', 'Invoice  ACME tag:Paid'],
  ])('ticks in %j the tag %j: %j', (text, name, written) => {
    expect(tickValue(text, 'tag', name)).toBe(written);
  });

  it('adds nothing when the tag is already ticked', () => {
    expect(tickValue('invoice TAG:PAID', 'tag', 'Paid')).toBe('invoice TAG:PAID');
  });

  it('closes a quote left open before adding, so the new word stays a word of its own', () => {
    expect(tickValue('invoice "annual rep', 'tag', 'Paid')).toBe('invoice "annual rep" tag:Paid');
    expect(tickValue('tag:"needs rev', 'tag', 'Paid')).toBe('tag:"needs rev" tag:Paid');
  });

  it('closes a quote left open on a backslash without changing what it holds', () => {
    const written = tickValue('"annual \\', 'tag', 'Paid');

    expect(written).toBe('"annual \\\\" tag:Paid');
    expect(tagTicks(written).ticked).toEqual(['Paid']);
  });
});

describe('unticking a tag', () => {
  it.each<[string, string, string]>([
    ['tag:paid', 'Paid', ''],
    ['invoice tag:paid', 'Paid', 'invoice'],
    ['tag:paid invoice', 'Paid', 'invoice'],
    ['invoice tag:paid acme', 'Paid', 'invoice acme'],
    ['invoice  tag:paid   acme', 'Paid', 'invoice   acme'],
    ['  tag:paid acme', 'Paid', '  acme'],
    ['Invoice tag:TAX tag:Paid ACME', 'Paid', 'Invoice tag:TAX ACME'],
    ['tag:paid invoice TAG:Paid', 'Paid', 'invoice'],
    ['x tag:"Paid"y', 'Paid', 'x y'],
    ['tag:"Paid"tag:"Tax"', 'Paid', 'tag:"Tax"'],
    ['invoice tag:"needs REVIEW" acme', 'Needs review', 'invoice acme'],
    ['-tag:paid tag:paid tag:paid,tax has:tag', 'Paid', '-tag:paid tag:paid,tax has:tag'],
    ['invoice tag:tax', 'Paid', 'invoice tag:tax'],
  ])('unticks in %j the tag %j: %j', (text, name, written) => {
    expect(untickValue(text, 'tag', name)).toBe(written);
  });
});

describe("a menu's Clear", () => {
  it.each<[string, string]>([
    ['tag:paid', ''],
    ['invoice tag:paid tag:tax acme', 'invoice acme'],
    ['invoice -tag:paid tag:a,b TAG:=x has:tag no:TAG tag:"open', 'invoice'],
    ['tag:paid "tag":x tg:y type:pdf has:customer', '"tag":x tg:y type:pdf has:customer'],
    ['invoice', 'invoice'],
  ])('clears the tag words of %j: %j', (text, written) => {
    expect(clearKey(text, 'tag')).toBe(written);
  });
});

describe('Clear filters', () => {
  it.each<[string, string]>([
    ['invoice tag:paid', 'invoice'],
    ['tag:paid invoice -tg:x "Due date":<2026 acme by:me', 'invoice acme'],
    ['"annual report" -draft 10:30 tag:paid', '"annual report" -draft 10:30'],
    ['tag:paid type:pdf', ''],
    ['invoice acme', 'invoice acme'],
  ])('keeps only the free words of %j: %j', (text, written) => {
    expect(clearFilters(text)).toBe(written);
  });
});

describe('counting key words', () => {
  it.each<[string, number]>([
    ['invoice', 0],
    ['invoice tag:paid', 1],
    ['tag:paid,tax -type:pdf "Due date":<2026 tg:x has:tag', 5],
  ])('counts the key words of %j: %d', (text, count) => {
    expect(keyWordCount(text)).toBe(count);
  });
});

describe('the round trip', () => {
  it.each(tags.map(({ name }) => name))(
    'reads back the written tag %j as the same tick',
    (name) => {
      const written = tickValue('invoice', 'tag', name);

      expect(tagTicks(written)).toEqual({ ticked: [name], onlyInBox: false, holdsAny: true });
      expect(untickValue(written, 'tag', name)).toBe('invoice');
    },
  );

  it('reads back several written tags as the same ticks, in order', () => {
    const names = ['Tax', 'Needs review', 'Say "hi"'];
    const written = names.reduce((text, name) => tickValue(text, 'tag', name), 'acme');

    expect(tagTicks(written).ticked).toEqual(names);
  });
});

// The Type and Uploaded by menus: several ticked values share one comma word (any of).

/** The Type menu's choices, by the short words it writes. */
const types = ['pdf', 'word', 'excel', 'image'].map((name) => ({ name }));

/** The Uploaded by menu's choices: `me`, then each teammate by email. */
const people = ['me', 'sara@example.com', 'o.brien@example.com'].map((name) => ({ name }));

/** The types `text` ticks in the Type menu, and whether it has type words it can't draw. */
function typeTicks(text: string) {
  const { ticked, onlyInBox, holdsAny } = readTicks(text, 'type', types);
  return { ticked: ticked.map(({ name }) => name), onlyInBox, holdsAny };
}

/** The people `text` ticks in the Uploaded by menu. */
const byTicks = (text: string) => readTicks(text, 'by', people).ticked.map(({ name }) => name);

describe('reading the ticks of a comma word', () => {
  it.each<[string, string[]]>([
    ['type:pdf', ['pdf']],
    ['TYPE:PDF', ['pdf']],
    ['type:pdf,word', ['pdf', 'word']],
    ['type:Word,PDF', ['word', 'pdf']],
    ['type:"pdf",word', ['pdf', 'word']],
    ['type:pdf,,word', ['pdf', 'word']],
    ['type:pdf,pdf', ['pdf']],
    ['type:pdf invoice type:image', ['pdf', 'image']],
    ['invoice type:excel', ['excel']],
  ])('ticks %s as %j', (text, ticked) => {
    expect(typeTicks(text)).toEqual({ ticked, onlyInBox: false, holdsAny: true });
  });

  it.each([
    ['-type:pdf', 'a "not" word'],
    ['-type:pdf,word', 'a "not" comma word'],
    ['type:=pdf', 'another operator'],
    ['type:pdf..word', 'a range'],
    ['type:docx', 'a type not in the menu'],
    ['type:application/pdf', 'a MIME type'],
    ['type:', 'no value'],
    ['type:"pdf', 'an unclosed quote'],
    ['has:type', 'has: on the key'],
    ['no:TYPE', 'no: on the key'],
  ])('never ticks %s (%s) and says it is only in the box', (text) => {
    expect(typeTicks(text)).toEqual({ ticked: [], onlyInBox: true, holdsAny: true });
  });

  it('ticks the values it knows and says the rest of the word is only in the box', () => {
    expect(typeTicks('type:pdf,docx')).toEqual({
      ticked: ['pdf'],
      onlyInBox: true,
      holdsAny: true,
    });
  });

  it('finds no type word in other keys or a quoted key', () => {
    expect(typeTicks('tag:pdf "type":pdf by:me')).toEqual({
      ticked: [],
      onlyInBox: false,
      holdsAny: false,
    });
  });

  it.each<[string, string[]]>([
    ['by:me', ['me']],
    ['BY:ME', ['me']],
    ['by:Sara@Example.com', ['sara@example.com']],
    ['by:me,sara@example.com', ['me', 'sara@example.com']],
    ['by:"Sara Khan"', []],
    ['by:gone@example.com', []],
    ['-by:me', []],
  ])('ticks the people of %s as %j', (text, ticked) => {
    expect(byTicks(text)).toEqual(ticked);
  });

  it('says a deleted person in the words is only in the box', () => {
    expect(readTicks('by:gone@example.com', 'by', people)).toEqual({
      ticked: [],
      onlyInBox: true,
      holdsAny: true,
    });
  });
});

describe('ticking a value of a comma word', () => {
  it.each<[string, string, string]>([
    ['', 'pdf', 'type:pdf'],
    ['invoice', 'pdf', 'invoice type:pdf'],
    ['invoice type:pdf', 'word', 'invoice type:pdf,word'],
    ['type:pdf invoice', 'word', 'type:pdf,word invoice'],
    ['type:PDF,word acme', 'image', 'type:PDF,word,image acme'],
    ['type:"pdf" acme', 'word', 'type:"pdf",word acme'],
    ['TYPE:pdf', 'word', 'TYPE:pdf,word'],
    ['type:docx', 'pdf', 'type:docx,pdf'],
    ['-type:pdf', 'pdf', '-type:pdf type:pdf'],
    ['-type:pdf invoice', 'word', '-type:pdf invoice type:word'],
    ['type:=pdf', 'word', 'type:=pdf type:word'],
    ['has:type', 'word', 'has:type type:word'],
    ['type:"pdf', 'word', 'type:"pdf" type:word'],
  ])('ticks in %j the type %j: %j', (text, name, written) => {
    expect(tickValue(text, 'type', name)).toBe(written);
  });

  it.each<[string, string, string]>([
    ['invoice', 'me', 'invoice by:me'],
    ['invoice', 'sara@example.com', 'invoice by:sara@example.com'],
    ['by:me invoice', 'sara@example.com', 'by:me,sara@example.com invoice'],
  ])('ticks in %j the person %j: %j', (text, name, written) => {
    expect(tickValue(text, 'by', name)).toBe(written);
  });

  it('adds nothing when the value is already ticked', () => {
    expect(tickValue('invoice TYPE:word,PDF', 'type', 'pdf')).toBe('invoice TYPE:word,PDF');
  });
});

describe('unticking a value of a comma word', () => {
  it.each<[string, string, string]>([
    ['type:pdf,word', 'pdf', 'type:word'],
    ['type:pdf,word', 'word', 'type:pdf'],
    ['type:pdf,word,image acme', 'word', 'type:pdf,image acme'],
    ['type:PDF,"word",image', 'word', 'type:PDF,image'],
    ['type:pdf,,word', 'word', 'type:pdf'],
    ['type:pdf,PDF,word', 'pdf', 'type:word'],
    ['invoice type:pdf acme', 'pdf', 'invoice acme'],
    ['type:pdf invoice type:pdf,word', 'pdf', 'invoice type:word'],
    ['-type:pdf type:pdf,word', 'pdf', '-type:pdf type:word'],
    ['type:pdf,docx', 'pdf', 'type:docx'],
    ['has:type type:word', 'pdf', 'has:type type:word'],
    ['by:me,sara@example.com', 'me', 'by:sara@example.com'],
    ['invoice by:ME', 'me', 'invoice'],
  ])('unticks in %j the value %j: %j', (text: string, name: string, written: string) => {
    const key = text.includes('by:') || text.includes('BY:') ? 'by' : 'type';

    expect(untickValue(text, key, name)).toBe(written);
  });
});

describe("a comma word menu's Clear", () => {
  it('clears every word of its key, keeping the rest', () => {
    expect(clearKey('invoice type:pdf,word -type:image has:type by:me acme', 'type')).toBe(
      'invoice by:me acme',
    );
    expect(clearKey('by:me -by:sara@example.com invoice type:pdf', 'by')).toBe('invoice type:pdf');
  });
});

describe('the round trip of comma words', () => {
  it.each(types.map(({ name }) => name))('reads back the written type %j', (name) => {
    const written = tickValue('invoice', 'type', name);

    expect(typeTicks(written)).toEqual({ ticked: [name], onlyInBox: false, holdsAny: true });
    expect(untickValue(written, 'type', name)).toBe('invoice');
  });

  it.each(people.map(({ name }) => name))('reads back the written person %j', (name) => {
    const written = tickValue('invoice', 'by', name);

    expect(byTicks(written)).toEqual([name]);
    expect(untickValue(written, 'by', name)).toBe('invoice');
  });

  it('reads back several ticked people as one comma word, in order', () => {
    const names = ['sara@example.com', 'me', 'o.brien@example.com'];
    const written = names.reduce((text, name) => tickValue(text, 'by', name), 'acme');

    expect(written).toBe('acme by:sara@example.com,me,o.brien@example.com');
    expect(byTicks(written)).toEqual(names);
    const emptied = names.reduce((text, name) => untickValue(text, 'by', name), written);
    expect(emptied).toBe('acme');
  });
});
