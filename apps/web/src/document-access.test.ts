import { describe, expect, it } from 'vitest';
import {
  type AccessOnDocument,
  documentAccessOutcome,
  documentLevelChoices,
  followAgainLabel,
  followsLine,
  gettingBackLine,
  losingLine,
  ownDocumentLoss,
  peopleToOffer,
  readOnlyLines,
  startingPeople,
} from './document-access';
import type { FolderLevel } from './levels';

const user = (id: string, name: string, deactivated = false) => ({ id, name, deactivated });
const sara = user('sara', 'Sara Hill');
const ali = user('ali', 'Ali Khan');
const lena = user('lena', 'Lena Brandt');
const jonas = user('jonas', 'Jonas Weber');
const tom = user('tom', 'Tom Reyes', true);
const seer = (
  who: ReturnType<typeof user>,
  maxLevel: FolderLevel,
  limitedBy: 'folder' | 'role' = 'folder',
) => ({ user: who, maxLevel, limitedBy });

/** "Contracts" is seen by Sara (manage), Ali (edit), Lena (view), Jonas (a Viewer) and Tom (deactivated). */
const contracts: AccessOnDocument = {
  limited: false,
  people: [],
  folder: {
    id: 'contracts',
    name: 'Contracts',
    people: [
      seer(ali, 'edit'),
      seer(jonas, 'download', 'role'),
      seer(lena, 'view'),
      seer(sara, 'manage'),
      seer(tom, 'edit'),
    ],
    ownerAndAdmins: 2,
  },
};
const atTop: AccessOnDocument = {
  ...contracts,
  folder: { ...contracts.folder, id: null, name: null },
};
const limitedToSara: AccessOnDocument = {
  ...contracts,
  limited: true,
  people: [{ user: sara, level: 'manage', savedLevel: 'manage' }],
};

describe('what a document following its folder says', () => {
  it('names the folder, or everyone in the organization at the top', () => {
    expect(followsLine('Contracts')).toBe('Follows folder Contracts');
    expect(followsLine(null)).toBe('Follows everyone in the organization');
  });

  it('offers following the folder again by its name', () => {
    expect(followAgainLabel('Contracts')).toBe('Follow Contracts again');
    expect(followAgainLabel(null)).toBe('Follow everyone again');
  });
});

describe('who loses access when the document is limited', () => {
  it('names the active people of the folder left off the starting list', () => {
    expect(losingLine(contracts, [sara.id, lena.id], 'Salary agreement.pdf')).toBe(
      'Ali Khan and Jonas Weber will lose access to Salary agreement.pdf.',
    );
  });

  it('never names the deactivated (the Owner and Admins are never among the folder people)', () => {
    expect(losingLine(contracts, [], 'Salary agreement.pdf')).toBe(
      'Ali Khan, Jonas Weber, Lena Brandt and Sara Hill will lose access to Salary agreement.pdf.',
    );
  });

  it('says nothing when nobody loses access', () => {
    expect(
      losingLine(contracts, [sara.id, ali.id, lena.id, jonas.id], 'Salary agreement.pdf'),
    ).toBeUndefined();
  });
});

describe('who gets access back when the document follows its folder again', () => {
  it('names the active people of the folder not on the document now', () => {
    expect(gettingBackLine(limitedToSara)).toBe(
      'Ali Khan, Jonas Weber and Lena Brandt will get access back.',
    );
  });

  it('says so when nobody gets access back', () => {
    const everyone: AccessOnDocument = {
      ...limitedToSara,
      people: [ali, jonas, lena, sara].map((who) => ({
        user: who,
        level: 'view' as const,
        savedLevel: 'view' as const,
      })),
    };
    expect(gettingBackLine(everyone)).toBe('Nobody else gets access back.');
  });
});

describe('who "+ Add" offers', () => {
  it('offers only the active people of the folder not named yet, with the most each may get', () => {
    expect(
      peopleToOffer(contracts, [sara.id]).map(({ user, maxLevel }) => `${user.name} ${maxLevel}`),
    ).toEqual(['Ali Khan edit', 'Jonas Weber download', 'Lena Brandt view']);
  });
});

describe('the level menu of a named person', () => {
  const shown = (person: Parameters<typeof documentLevelChoices>[0], access: AccessOnDocument) =>
    documentLevelChoices(person, access).map(({ label, note, reachable }) =>
      reachable ? label : `(greyed) ${label}: ${note}`,
    );

  it('greys the levels past their folder level, saying what the folder gives them', () => {
    expect(shown(seer(lena, 'view'), contracts)).toEqual([
      'Can view',
      '(greyed) Can download: Contracts gives Lena View',
      '(greyed) Can upload: Contracts gives Lena View',
      '(greyed) Can edit: Contracts gives Lena View',
      '(greyed) Can delete: Contracts gives Lena View',
      '(greyed) Can manage access: Contracts gives Lena View',
    ]);
  });

  it('greys the levels past their role, saying the role', () => {
    expect(shown(seer(jonas, 'download', 'role'), contracts).slice(1, 3)).toEqual([
      'Can download',
      '(greyed) Can upload: Jonas is a Viewer',
    ]);
  });

  it('words the default level at the top', () => {
    expect(shown(seer(ali, 'delete'), atTop).at(-1)).toBe(
      '(greyed) Can manage access: The default level gives Ali Delete',
    );
  });

  it('offers every level to someone the folder gives Manage access', () => {
    expect(shown(seer(sara, 'manage'), contracts).every((line) => !line.startsWith('('))).toBe(
      true,
    );
  });
});

describe('who limiting starts with', () => {
  it('starts with nobody for the Owner and Admins', () => {
    expect(startingPeople(contracts, { userId: 'owner', seesEverything: true }, 'manage')).toEqual(
      [],
    );
  });

  it('starts with only a Member manager, at their current level', () => {
    expect(startingPeople(contracts, { userId: sara.id, seesEverything: false }, 'manage')).toEqual(
      [{ user: sara, level: 'manage' }],
    );
  });
});

describe('what someone without Manage access sees', () => {
  it('says the document follows its folder and their own level', () => {
    expect(readOnlyLines({ limited: false, level: 'edit', folder: { name: 'Contracts' } })).toEqual(
      ['Follows folder Contracts', 'You can edit.'],
    );
  });

  it('says only that a limited document is limited, never who else is named', () => {
    expect(readOnlyLines({ limited: true, level: 'view', folder: null })).toEqual([
      'Limited to chosen people',
      'You can view.',
    ]);
  });
});

describe('the confirm before a manager locks themselves out', () => {
  const me = { userId: sara.id, seesEverything: false };
  const title = 'Salary agreement.pdf';

  it('asks before limiting without naming themselves', () => {
    expect(ownDocumentLoss({ kind: 'limit', starting: [ali.id] }, me, title)).toEqual({
      question: 'Lose access to “Salary agreement.pdf”?',
      line: "You won't see this document any more. Only someone who manages it, the Owner or an Admin can give it back.",
      confirm: 'Yes, limit it',
    });
    expect(ownDocumentLoss({ kind: 'limit', starting: [sara.id] }, me, title)).toBeUndefined();
  });

  it('asks before removing themselves', () => {
    expect(ownDocumentLoss({ kind: 'remove', userId: sara.id }, me, title)?.confirm).toBe(
      'Yes, remove me',
    );
    expect(ownDocumentLoss({ kind: 'remove', userId: ali.id }, me, title)).toBeUndefined();
  });

  it('asks before lowering themselves below Manage access', () => {
    expect(ownDocumentLoss({ kind: 'level', userId: sara.id, level: 'edit' }, me, title)).toEqual({
      question: 'Stop managing “Salary agreement.pdf”?',
      line: "You won't be able to choose who has access to it any more. Only someone who manages it, the Owner or an Admin can give it back.",
      confirm: 'Yes, change my level',
    });
    expect(
      ownDocumentLoss({ kind: 'level', userId: ali.id, level: 'view' }, me, title),
    ).toBeUndefined();
  });

  it('never asks the Owner or an Admin, who always have access', () => {
    const admin = { userId: 'ada', seesEverything: true };
    expect(ownDocumentLoss({ kind: 'limit', starting: [] }, admin, title)).toBeUndefined();
  });
});

describe('what came of a change', () => {
  it('gives the access after it', () => {
    expect(documentAccessOutcome(200, contracts)).toEqual({ kind: 'done', access: contracts });
  });

  it("gives the api's words for a person who can't be named", () => {
    const detail = "Lena Brandt can't see this document's folder, so they can't be added.";
    expect(documentAccessOutcome(422, { code: 'not_in_folder', detail })).toEqual({
      kind: 'failed',
      why: detail,
    });
  });

  it('says the document is gone, and what a refusal by the level says', () => {
    expect(documentAccessOutcome(404, { code: 'document_not_found', detail: 'x' })).toEqual({
      kind: 'failed',
      why: "This document isn't available any more.",
    });
    expect(documentAccessOutcome(403, { code: 'level_too_low', detail: 'x' })).toEqual({
      kind: 'failed',
      why: "Your level in this folder doesn't allow this.",
    });
  });
});
