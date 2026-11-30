import { describe, expect, it } from 'vitest';
import { folderTree, type Folder } from './folder-tree';
import { moveWarning } from './move-warning';

const folder = (id: string, name: string, parentId: string | null, limited = false): Folder => ({
  id,
  parentId,
  name,
  limited,
  documentCount: 0,
  level: 'delete',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

// HR and Board are limited, and so is HR/Payroll; HR/Contracts follows HR; Sales is open.
const tree = folderTree([
  folder('hr', 'HR', null, true),
  folder('contracts', 'Contracts', 'hr'),
  folder('payroll', 'Payroll', 'hr', true),
  folder('board', 'Board', null, true),
  folder('sales', 'Sales', null),
]);

const owner = { seesEverything: true };
const member = { seesEverything: false };

const document = (from: string | null, to: string | null, who = member) =>
  moveWarning(tree, { name: 'Offer.pdf', moving: { documentIn: from }, to, ...who });

const moveFolder = (id: string, to: string | null, who = member) =>
  moveWarning(tree, { name: 'The folder', moving: { folder: id }, to, ...who });

describe('the warning after picking where something moves', () => {
  it('warns that fewer people will see it when it goes into a limited folder', () => {
    expect(document('sales', 'hr')).toEqual({
      question: 'Move “Offer.pdf” to HR?',
      line: 'Only the people with access to HR will see this.',
    });
    expect(document('hr', 'payroll', owner)?.line).toBe(
      'Only the people with access to Payroll will see this.',
    );
    expect(moveFolder('sales', 'contracts')?.line).toBe(
      'Only the people with access to HR will see this.',
    );
  });

  it('says nothing when who sees it doesn’t change', () => {
    expect(document('hr', 'contracts')).toBeUndefined();
    expect(document('contracts', 'hr', owner)).toBeUndefined();
    expect(document('sales', null)).toBeUndefined();
    expect(moveFolder('sales', null, owner)).toBeUndefined();
  });

  it('warns the Owner and Admins first when more people would see it', () => {
    expect(document('hr', null, owner)).toEqual({
      question: 'Move “Offer.pdf” to Documents?',
      line: 'More people will see this: everyone in the organization.',
    });
    expect(document('payroll', 'hr', owner)?.line).toBe(
      'More people will see this: everyone who can see HR.',
    );
    expect(moveFolder('contracts', 'sales', owner)?.line).toBe(
      'More people will see this: everyone in the organization.',
    );
  });

  it('names who will see it, for everyone, when it goes from one limited folder to an unrelated one', () => {
    const line = 'Only the people with access to Board will see this.';
    expect(document('hr', 'board')?.line).toBe(line);
    expect(document('hr', 'board', owner)?.line).toBe(line);
    expect(moveFolder('contracts', 'board', owner)?.line).toBe(line);
  });

  it('leaves a Member’s widening move to the api, which refuses it', () => {
    expect(document('hr', null)).toBeUndefined();
    expect(moveFolder('contracts', null)).toBeUndefined();
  });

  it('never warns of more people for a limited folder, which keeps its own list', () => {
    expect(moveFolder('payroll', null, owner)).toBeUndefined();
    expect(moveFolder('payroll', 'board', owner)?.line).toBe(
      'Only the people with access to Board will see this.',
    );
    expect(moveFolder('board', 'contracts')?.line).toBe(
      'Only the people with access to HR will see this.',
    );
  });
});
