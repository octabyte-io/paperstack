import { readFieldWords, readTicks } from '@paperstack/search-words';
import { describe, expect, it } from 'vitest';
import type { Field } from './field-list';
import type { FieldCondition } from './filter-address';
import { filterSearchWords } from './filter-search-words';
import { drawnCondition, wordUsers } from './search-field-words';
import type { DocumentTag } from './tag-line';
import type { ListedUser } from './user-list';

const tag = (id: string, name: string): DocumentTag => ({ id, name, color: 'blue' });
const paid = tag('t1', 'Paid');
const taxYear = tag('t2', 'Tax year 2025');
const quoted = tag('t3', 'Say "hi", then');
const german = tag('t4', 'Prüfung');

const option = (id: string, name: string) =>
  ({ id, name, color: 'blue', documentCount: 1 }) as const;
const vendor: Field = { id: 'f1', name: 'Vendor', type: 'text', documentCount: 2 };
const amount: Field = { id: 'f2', name: 'Amount', type: 'number', documentCount: 2 };
const reviewer: Field = {
  id: 'f3',
  name: 'Reviewer',
  type: 'user',
  allowMultiple: true,
  documentCount: 2,
};
const department: Field = {
  id: 'f4',
  name: 'Kostenstelle Süd',
  type: 'select',
  documentCount: 2,
  options: [option('o1', 'Finance, Legal'), option('o2', 'Sales')],
};
const dueDate: Field = { id: 'f5', name: 'Due Date', type: 'date', documentCount: 2 };
const fields = [vendor, amount, reviewer, department, dueDate];

const sara: ListedUser = {
  id: 'u1',
  name: 'Sara Khan',
  email: 'sara@example.com',
  deactivated: false,
};
const users = [sara];

const condition = (
  field: Field,
  word: FieldCondition['condition'],
  value?: string,
): FieldCondition => ({ fieldId: field.id, condition: word, value });

const words = (tags: readonly DocumentTag[], conditions: readonly FieldCondition[]) =>
  filterSearchWords({ tags, conditions }, fields, users);

describe('the search words of a Documents filter', () => {
  it('writes each tag as a tag word by its name, quoted when it needs to be', () => {
    expect(words([paid], [])).toBe('tag:Paid');
    expect(words([paid, taxYear, german], [])).toBe('tag:Paid tag:"Tax year 2025" tag:Prüfung');
  });

  it('writes each field condition as the Fields menu writes it, by names', () => {
    expect(words([], [condition(vendor, 'contains', 'Acme Corp')])).toBe('Vendor:"Acme Corp"');
    expect(words([], [condition(amount, 'gt', '100')])).toBe('Amount:>100');
    expect(words([], [condition(dueDate, 'between', '2026-01-01,2026-03-31')])).toBe(
      '"Due Date":2026-01-01..2026-03-31',
    );
    expect(words([], [condition(department, 'any', 'o1,o2')])).toBe(
      '"Kostenstelle Süd":"Finance, Legal",Sales',
    );
    expect(words([], [condition(reviewer, 'all', 'me,u1')])).toBe(
      'Reviewer:me Reviewer:sara@example.com',
    );
    expect(words([], [condition(dueDate, 'empty')])).toBe('no:"Due Date"');
  });

  it('writes tags first, then the field conditions, each in the filter’s order', () => {
    expect(
      words([quoted, paid], [condition(amount, 'lt', '5'), condition(vendor, 'is', 'X')]),
    ).toBe('tag:"Say \\"hi\\", then" tag:Paid Amount:<5 Vendor:=X');
  });

  it.each([
    ['a field', { fieldId: 'gone', condition: 'filled', value: undefined }],
    ['an option', condition(department, 'any', 'o1,o9')],
    ['a user', condition(reviewer, 'any', 'u9')],
  ] as const)('gives no words when a condition names %s the page doesn’t know', (_, gone) => {
    expect(words([paid], [condition(amount, 'gt', '100'), gone])).toBeUndefined();
  });

  it('reads back on the search page as the same tags and conditions ticked', () => {
    const tags = [paid, taxYear, quoted, german];
    const conditions = [
      condition(vendor, 'contains', 'Acme, "Ltd"'),
      condition(department, 'any', 'o1'),
      condition(reviewer, 'any', 'u1,me'),
      condition(dueDate, 'before', '2026-10-31'),
    ];
    const text = words(tags, conditions) ?? '';
    const ticks = readTicks(text, 'tag', tags);
    expect(ticks.ticked).toEqual(tags);
    expect(ticks.onlyInBox).toBe(false);
    const drawn = readFieldWords(text, fields, wordUsers(users));
    expect(drawn.onlyInBox).toBe(false);
    expect(drawn.drawn.map((each) => drawnCondition(each, users))).toEqual(conditions);
  });
});
