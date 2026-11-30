import { describe, expect, it } from 'vitest';
import {
  addFieldCondition,
  clearFieldWords,
  type ConditionWord,
  fieldWordCount,
  fieldWordsOf,
  readFieldWords,
  removeFieldCondition,
  type WordField,
} from './field-words.js';

/** The organization's fields, as the field list gives them. */
const customer: WordField = { name: 'Customer', type: 'text' };
const site: WordField = { name: 'Site', type: 'link' };
const amount: WordField = { name: 'Amount', type: 'number' };
const due: WordField = { name: 'Due date', type: 'date' };
const met: WordField = { name: 'Met at', type: 'date_time' };
const paid: WordField = { name: 'Paid', type: 'yes_no' };
const kind: WordField = {
  name: 'Kind',
  type: 'select',
  options: [{ name: 'Invoice' }, { name: 'Credit note' }, { name: 'a,b' }, { name: 'Größe ✓' }],
};
const labels: WordField = {
  name: 'Labels',
  type: 'multi_select',
  options: [{ name: 'Red' }, { name: 'Blue' }, { name: 'Say "hi"' }],
};
const owner: WordField = { name: 'Owner', type: 'user' };
const quoteName: WordField = { name: 'Say "hi"', type: 'text' };
const commaName: WordField = { name: 'a,b', type: 'text' };
const größe: WordField = { name: 'Größe', type: 'text' };
const typeField: WordField = { name: 'Type', type: 'text' };
const tagField: WordField = { name: 'tag', type: 'text' };
const fields = [
  customer,
  site,
  amount,
  due,
  met,
  paid,
  kind,
  labels,
  owner,
  quoteName,
  commaName,
  größe,
  typeField,
  tagField,
];

/** The people a people field's word can name, as the menu writes them. */
const people = [{ name: 'Sara Khan' }, { name: 'Bo' }];

/** A condition the walk hands back, by names. */
const made = (field: WordField, condition: ConditionWord, ...values: string[]) => ({
  field,
  condition,
  values,
});

/** Each walk condition, and the field words it is written as. */
const written: [string, ReturnType<typeof made>, string[]][] = [
  ['text contains', made(customer, 'contains', 'Acme'), ['Customer:Acme']],
  ['text contains with a space', made(customer, 'contains', 'Acme Ltd'), ['Customer:"Acme Ltd"']],
  ['text contains with a comma', made(customer, 'contains', 'a,b'), ['Customer:"a,b"']],
  [
    'text contains with a quote',
    made(customer, 'contains', 'Say "hi"'),
    ['Customer:"Say \\"hi\\""'],
  ],
  ['text contains starting with //', made(customer, 'contains', '//x'), ['Customer:"//x"']],
  ['text contains starting with >', made(customer, 'contains', '>5'), ['Customer:">5"']],
  ['text is', made(customer, 'is', 'Acme'), ['Customer:=Acme']],
  ['text is with a space', made(customer, 'is', 'Acme Ltd'), ['Customer:="Acme Ltd"']],
  ['link contains', made(site, 'contains', 'acme.com'), ['Site:acme.com']],
  ['link is', made(site, 'is', 'https://acme.com'), ['Site:=https://acme.com']],
  ['number is', made(amount, 'is', '100'), ['Amount:100']],
  ['number less than', made(amount, 'lt', '-2.5'), ['Amount:<-2.5']],
  ['number more than', made(amount, 'gt', '1000'), ['Amount:>1000']],
  ['number between', made(amount, 'between', '10', '20'), ['Amount:10..20']],
  ['date on', made(due, 'on', '2026-11-01'), ['"Due date":2026-11-01']],
  ['date before', made(due, 'before', '2026-11-01'), ['"Due date":<2026-11-01']],
  ['date after', made(due, 'after', '2026-11-01'), ['"Due date":>2026-11-01']],
  [
    'date between',
    made(due, 'between', '2026-11-01', '2026-11-30'),
    ['"Due date":2026-11-01..2026-11-30'],
  ],
  ['date and time on', made(met, 'on', '2026-11-01'), ['"Met at":2026-11-01']],
  ['yes/no is yes', made(paid, 'is', 'yes'), ['Paid:yes']],
  ['yes/no is no', made(paid, 'is', 'no'), ['Paid:no']],
  ['select any of one', made(kind, 'any', 'Invoice'), ['Kind:Invoice']],
  [
    'select any of several',
    made(kind, 'any', 'Invoice', 'Credit note'),
    ['Kind:Invoice,"Credit note"'],
  ],
  ['select option with a comma', made(kind, 'any', 'a,b'), ['Kind:"a,b"']],
  ['select option non-English', made(kind, 'any', 'Größe ✓'), ['Kind:"Größe ✓"']],
  ['multi-select any of', made(labels, 'any', 'Red', 'Blue'), ['Labels:Red,Blue']],
  ['multi-select all of', made(labels, 'all', 'Red', 'Blue'), ['Labels:Red', 'Labels:Blue']],
  ['multi-select option with a quote', made(labels, 'any', 'Say "hi"'), ['Labels:"Say \\"hi\\""']],
  ['people any of', made(owner, 'any', 'me', 'Sara Khan'), ['Owner:me,"Sara Khan"']],
  ['people all of', made(owner, 'all', 'me', 'Bo'), ['Owner:me', 'Owner:Bo']],
  ['is empty', made(customer, 'empty'), ['no:Customer']],
  ['is filled', made(customer, 'filled'), ['has:Customer']],
  ['is empty on a name with a space', made(due, 'empty'), ['no:"Due date"']],
  ['yes/no is not set', made(paid, 'empty'), ['no:Paid']],
  ['a name with a quote', made(quoteName, 'contains', 'x'), ['"Say \\"hi\\"":x']],
  ['a name with a comma', made(commaName, 'contains', 'x'), ['"a,b":x']],
  ['a name with non-English letters', made(größe, 'contains', 'x'), ['Größe:x']],
  ['a name that is a built-in key', made(typeField, 'contains', 'x'), ['"Type":x']],
  ['has: on a field called tag', made(tagField, 'filled'), ['has:"tag"']],
];

describe('writing a walk condition as field words', () => {
  it.each(written)('writes %s as %j', (_name, condition, words) => {
    expect(fieldWordsOf(condition)).toEqual(words);
  });

  it('adds the words at the end of the box after one space', () => {
    expect(addFieldCondition('invoice  ', made(customer, 'contains', 'Acme'))).toBe(
      'invoice Customer:Acme',
    );
    expect(addFieldCondition('', made(labels, 'all', 'Red', 'Blue'))).toBe(
      'Labels:Red Labels:Blue',
    );
    expect(addFieldCondition('invoice "acme', made(customer, 'filled'))).toBe(
      'invoice "acme" has:Customer',
    );
  });
});

/** What the Fields menu draws for `text`: each drawn condition as its words, and the rest. */
function draw(text: string) {
  const { drawn, onlyInBox, holdsAny } = readFieldWords(text, fields, people);
  return {
    drawn: drawn.map((condition) => fieldWordsOf(condition).join(' ')),
    onlyInBox,
    holdsAny,
  };
}

describe('reading the field words the Fields menu draws', () => {
  it.each(written.filter(([, , words]) => words.length === 1))(
    'reads back %s (%j) as the same condition',
    (_name, condition, [word = '']) => {
      const { drawn } = readFieldWords(`invoice ${word}`, fields, people);
      expect(drawn).toEqual([
        { field: condition.field, condition: condition.condition, values: condition.values },
      ]);
    },
  );

  it('reads back each word of a multi-select "all of" as its own line', () => {
    const text = addFieldCondition('', made(labels, 'all', 'Red', 'Blue'));
    expect(draw(text).drawn).toEqual(['Labels:Red', 'Labels:Blue']);
  });

  it.each([
    ['customer:acme', 'Customer:acme'],
    ['CUSTOMER:=ACME', 'Customer:=ACME'],
    ['"customer":"acme"', 'Customer:acme'],
    ['kind:invoice,"credit note"', 'Kind:Invoice,"Credit note"'],
    ['labels:RED', 'Labels:Red'],
    ['owner:ME,"sara khan"', 'Owner:me,"Sara Khan"'],
    ['paid:YES', 'Paid:yes'],
    ['NO:customer', 'no:Customer'],
    ['has:"due date"', 'has:"Due date"'],
    ['"due date":2026-11-01', '"Due date":2026-11-01'],
    ['größe:x', 'Größe:x'],
  ])('ignores case and needless quotes: %j draws as %j', (text, word) => {
    expect(draw(text)).toEqual({ drawn: [word], onlyInBox: false, holdsAny: true });
  });

  it.each([
    ['-customer:acme', 'a "not" word'],
    ['-has:customer', 'a "not" has:'],
    ['customer:a,b', 'an unquoted comma list on text'],
    ['customer:', 'no value'],
    ['customer:"acme', 'an unclosed quote'],
    ['customer:>acme', 'a comparison on text'],
    ['amount:=100', ':= on a number'],
    ['amount:>=100', '>= on a number'],
    ['amount:100..*', 'an open range'],
    ['amount:20..10', 'a reversed range'],
    ['amount:ten', 'not a number'],
    ['"due date":2026-11', 'a month'],
    ['"due date":2026', 'a year'],
    ['"due date":2026-02-30', 'not a real day'],
    ['"due date":>=2026-11-01', '>= on a date'],
    ['paid:maybe', 'not yes or no'],
    ['paid:=yes', ':= on yes/no'],
    ['kind:gone', 'a deleted option'],
    ['kind:invoice,gone', 'a list holding a deleted option'],
    ['kind:=invoice', ':= on a select'],
    ['owner:someone', 'a person not in the list'],
    ['owner:sara@acme.com', 'a person by email'],
    ['vendor:acme', 'a deleted field'],
    ['has:vendor', 'has: on a deleted field'],
    ['"due":2026', 'a quoted key no field has'],
  ])('never draws %j (%s): it is only in the box', (text) => {
    expect(draw(text)).toEqual({ drawn: [], onlyInBox: true, holdsAny: true });
  });

  it('draws the field words it can and says the rest are only in the box', () => {
    expect(draw('customer:acme invoice -amount:5 has:Paid')).toEqual({
      drawn: ['Customer:acme', 'has:Paid'],
      onlyInBox: true,
      holdsAny: true,
    });
  });

  it.each([
    ['invoice', 'free words alone'],
    ['tag:paid type:pdf by:me after:2026-01-01', 'built-in keys'],
    ['has:tag no:TAG', 'has: and no: on tags'],
    ['type:x', 'a built-in key, even with a field of that name'],
    ['"customer:acme"', 'a quoted free word'],
  ])('finds no field word in %j (%s)', (text) => {
    expect(draw(text)).toEqual({ drawn: [], onlyInBox: false, holdsAny: false });
  });
});

describe('removing a field word', () => {
  /** `text` with the condition the menu draws as `word` removed. */
  function remove(text: string, word: string) {
    const condition = readFieldWords(text, fields, people).drawn.find(
      (each) => fieldWordsOf(each).join(' ') === word,
    );
    if (!condition) throw new Error(`${word} is not drawn`);
    return removeFieldCondition(text, condition, fields, people);
  }

  it.each([
    ['invoice customer:acme  paid', 'Customer:acme', 'invoice  paid'],
    ['invoice  customer:acme paid', 'Customer:acme', 'invoice paid'],
    ['customer:acme invoice', 'Customer:acme', 'invoice'],
    ['invoice customer:acme', 'Customer:acme', 'invoice'],
    ['labels:red invoice labels:blue', 'Labels:Blue', 'labels:red invoice'],
    ['a has:"Due date" b', 'has:"Due date"', 'a b'],
    ['a -customer:acme customer:acme', 'Customer:acme', 'a -customer:acme'],
  ])('from %j, removing %j leaves %j', (text, word, left) => {
    expect(remove(text, word)).toBe(left);
  });
});

describe("the Fields menu's Clear", () => {
  it('cuts every field word, ones it cannot draw too, and keeps every other word', () => {
    expect(
      clearFieldWords(
        'invoice customer:acme -amount:5 vendor:x has:Customer no:gone tag:paid has:tag "type":x type:pdf',
      ),
    ).toBe('invoice tag:paid has:tag type:pdf');
  });
});

describe('counting field words for the cap of 5', () => {
  it.each([
    ['invoice', 0],
    ['customer:acme -amount:5 vendor:x', 3],
    ['"type":x tag:paid type:pdf', 1],
    ['has:customer no:customer', 0],
  ])('counts %j as %i', (text, count) => {
    expect(fieldWordCount(text)).toBe(count);
  });
});
