import { describe, expect, it } from 'vitest';
import type { Field } from './field-list';
import { chipParts, chipText } from './field-chip';
import type { FieldCondition } from './filter-address';

const vendor: Field = { id: 'f1', name: 'Vendor', type: 'text', documentCount: 2 };
const amount: Field = { id: 'f2', name: 'Amount', type: 'number', documentCount: 2 };
const reviewer: Field = {
  id: 'f3',
  name: 'Reviewer',
  type: 'user',
  allowMultiple: false,
  documentCount: 2,
};

const option = (id: string, name: string) =>
  ({ id, name, color: 'blue', documentCount: 1 }) as const;
const department: Field = {
  id: 'f4',
  name: 'Department',
  type: 'select',
  documentCount: 2,
  options: [option('o1', 'Finance'), option('o2', 'Legal'), option('o3', 'Sales')],
};
const labels: Field = {
  id: 'f5',
  name: 'Labels',
  type: 'multi_select',
  documentCount: 2,
  options: [option('o4', 'Urgent'), option('o5', 'Signed')],
};

const dueDate: Field = { id: 'f6', name: 'Due Date', type: 'date', documentCount: 2 };
const signedAt: Field = { id: 'f7', name: 'Signed At', type: 'date_time', documentCount: 2 };
const website: Field = { id: 'f8', name: 'Website', type: 'link', documentCount: 2 };
const paid: Field = { id: 'f9', name: 'Paid', type: 'yes_no', documentCount: 2 };

const on = (field: Field, condition: FieldCondition['condition'], value?: string) =>
  chipText([vendor, amount, reviewer, department, labels, dueDate, signedAt, website, paid], {
    fieldId: field.id,
    condition,
    value,
  });

describe('the words on a field condition chip', () => {
  it('reads a date condition with the day in full, never in a time zone', () => {
    expect(on(dueDate, 'on', '2026-03-12')).toBe('Due Date on Mar 12, 2026');
    expect(on(dueDate, 'empty')).toBe('Due Date is empty');
    expect(on(dueDate, 'before', '2026-10-31')).toBe('Due Date before Oct 31, 2026');
    expect(on(dueDate, 'after', '2026-10-31')).toBe('Due Date after Oct 31, 2026');
    expect(on(dueDate, 'between', '2026-10-01,2026-10-31')).toBe(
      'Due Date between Oct 1, 2026 and Oct 31, 2026',
    );
  });

  it('reads a date and time condition by its days, as they are days in the viewer’s zone', () => {
    expect(on(signedAt, 'on', '2026-10-31')).toBe('Signed At on Oct 31, 2026');
  });

  it('reads a link condition as written', () => {
    expect(on(website, 'contains', 'acme.com/docs')).toBe('Website contains acme.com/docs');
  });

  it('reads the three yes/no answers apart: yes, no and not set', () => {
    expect(on(paid, 'is', 'yes')).toBe('Paid is yes');
    expect(on(paid, 'is', 'no')).toBe('Paid is no');
    expect(on(paid, 'empty')).toBe('Paid is not set');
  });

  it('reads a text condition in plain words', () => {
    expect(on(vendor, 'is', 'Acme: North, South')).toBe('Vendor is Acme: North, South');
    expect(on(vendor, 'contains', 'acm')).toBe('Vendor contains acm');
  });

  it('reads a number condition with commas between thousands', () => {
    expect(on(amount, 'is', '1234.5')).toBe('Amount is 1,234.5');
    expect(on(amount, 'lt', '1000')).toBe('Amount less than 1,000');
    expect(on(amount, 'gt', '-2500')).toBe('Amount more than -2,500');
    expect(on(amount, 'between', '1000,5000')).toBe('Amount between 1,000 and 5,000');
  });

  it('reads a select condition naming its options from the field list', () => {
    expect(on(department, 'any', 'o1')).toBe('Department is Finance');
    expect(on(department, 'any', 'o1,o2,o3')).toBe('Department is Finance, Legal or Sales');
    expect(on(department, 'any', 'o9')).toBe('Department is a removed option');
  });

  it('reads a multi-select condition as has any of, or has all of', () => {
    expect(on(labels, 'any', 'o4,o5')).toBe('Labels has Urgent or Signed');
    expect(on(labels, 'all', 'o4,o5')).toBe('Labels has Urgent and Signed');
  });

  it('reads empty and filled on any field', () => {
    expect(on(vendor, 'empty')).toBe('Vendor is empty');
    expect(on(amount, 'filled')).toBe('Amount has a value');
    expect(on(reviewer, 'empty')).toBe('Reviewer is empty');
  });

  it('names the field as the field list names it now, so a rename shows at once', () => {
    const renamed = { ...vendor, name: 'Supplier' };

    expect(chipText([renamed], { fieldId: 'f1', condition: 'is', value: 'Acme' })).toBe(
      'Supplier is Acme',
    );
  });

  it('reads a field missing from the field list as an unknown field', () => {
    expect(chipText([], { fieldId: 'f9', condition: 'filled', value: undefined })).toBe(
      'Unknown field has a value',
    );
  });

  const sara = { id: 'u2', name: 'Sara Hill', email: 'sara@example.com', deactivated: false };
  const tom = { id: 'u3', name: 'Tom Reed', email: 'tom@example.com', deactivated: true };
  const approvers: Field = { ...reviewer, name: 'Approvers', allowMultiple: true };
  const users = (condition: FieldCondition, list = [sara, tom]) =>
    chipParts([reviewer, approvers], condition, list);

  it('names users from the user list, "me" as me, so a rename shows at once', () => {
    expect(on(reviewer, 'any', 'me')).toBe('Reviewer is me');
    expect(users({ fieldId: 'f3', condition: 'any', value: 'me,u2' })).toMatchObject({
      name: 'Reviewer',
      said: 'is',
      value: 'me or Sara Hill',
    });
    expect(
      users({ fieldId: 'f3', condition: 'any', value: 'u2' }, [{ ...sara, name: 'Sara Ng' }]).value,
    ).toBe('Sara Ng');
  });

  it('reads a many-user field with has, and all of its users with and', () => {
    expect(
      chipText([approvers], { fieldId: 'f3', condition: 'all', value: 'u2,u3' }, [sara, tom]),
    ).toBe('Approvers has Sara Hill and Tom Reed');
    expect(
      chipText([approvers], { fieldId: 'f3', condition: 'any', value: 'me,u3' }, [sara, tom]),
    ).toBe('Approvers has me or Tom Reed');
  });

  it('marks a deactivated user, and reads one missing from the user list as a teammate', () => {
    expect(users({ fieldId: 'f3', condition: 'any', value: 'u3,u9' }).pieces).toEqual([
      { text: 'Tom Reed', deactivated: true },
      { text: ' or ' },
      { text: 'a teammate' },
    ]);
  });
});
