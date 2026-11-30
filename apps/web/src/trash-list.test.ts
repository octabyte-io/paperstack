import { describe, expect, it } from 'vitest';
import { daysLeft, deleteForGoodConfirm, restoreToTopConfirm } from './trash-list';

const now = new Date('2026-10-12T12:00:00.000Z');

describe('the days a trashed document has left', () => {
  it('counts whole days until it is deleted for good', () => {
    expect(daysLeft('2026-11-11T12:00:00.000Z', now)).toEqual({
      label: '30 days left',
      soon: false,
    });
  });

  it('counts a part of a day as a day', () => {
    expect(daysLeft('2026-10-20T12:01:00.000Z', now).label).toBe('9 days left');
  });

  it('turns to a warning at 7 days or fewer', () => {
    expect(daysLeft('2026-10-20T12:00:00.000Z', now)).toEqual({
      label: '8 days left',
      soon: false,
    });
    expect(daysLeft('2026-10-19T12:00:00.000Z', now)).toEqual({
      label: '7 days left',
      soon: true,
    });
  });

  it('says one day in the singular', () => {
    expect(daysLeft('2026-10-12T13:00:00.000Z', now)).toEqual({
      label: '1 day left',
      soon: true,
    });
  });

  it('says it goes today once its time has come and the daily sweep has not run yet', () => {
    expect(daysLeft('2026-10-12T11:00:00.000Z', now)).toEqual({
      label: 'Deleted for good today',
      soon: true,
    });
  });
});

describe('the confirm box before deletingForGood', () => {
  it('asks to delete one document for good by its title, with a red Delete for good', () => {
    expect(deleteForGoodConfirm({ kind: 'one', title: 'Old lease' })).toEqual({
      question: 'Delete “Old lease” for good?',
      description: "It can't be restored afterwards, and its file is removed too.",
      confirmLabel: 'Delete for good',
    });
  });

  it('asks to empty the whole trash, with a red Empty trash', () => {
    expect(deleteForGoodConfirm({ kind: 'all' })).toEqual({
      question: 'Empty the trash?',
      description:
        "Everything in the trash now is deleted for good, with its files. It can't be restored afterwards.",
      confirmLabel: 'Empty trash',
    });
  });
});

describe('the warning before restoring a document to the top', () => {
  const person = (name: string, deactivated = false) => ({ id: name, name, deactivated });

  it('says everyone will see a document that follows its folder', () => {
    expect(restoreToTopConfirm({ title: 'Minutes', peopleWithAccess: null })).toEqual({
      question: 'Restore “Minutes” to the top?',
      description: 'Everyone in the organization will be able to see this.',
      confirmLabel: 'Restore',
    });
  });

  it('names the people with access to a limited document instead', () => {
    const people = [person('Omar Haddad'), person('Sara Khan')];

    expect(
      restoreToTopConfirm({ title: 'Salary agreement', peopleWithAccess: people }).description,
    ).toBe('Only the people with access to this document will see it: Omar Haddad and Sara Khan.');
    expect(
      restoreToTopConfirm({
        title: 'Salary agreement',
        peopleWithAccess: [person('Ali Raza'), ...people],
      }).description,
    ).toBe(
      'Only the people with access to this document will see it: Ali Raza, Omar Haddad and Sara Khan.',
    );
  });

  it('marks a deactivated person', () => {
    expect(
      restoreToTopConfirm({ title: 'Lease', peopleWithAccess: [person('Lena Weber', true)] })
        .description,
    ).toBe('Only the people with access to this document will see it: Lena Weber (deactivated).');
  });

  it('says only the Owner and Admins will see a limited document naming nobody', () => {
    expect(restoreToTopConfirm({ title: 'Board pack', peopleWithAccess: [] }).description).toBe(
      'Only the people with access to this document will see it: the Owner and Admins.',
    );
  });
});
