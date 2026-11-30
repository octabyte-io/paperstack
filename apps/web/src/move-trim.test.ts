import { describe, expect, it } from 'vitest';
import { losingAccessOf, trimWarning } from './move-trim';

const priya = { id: '0190a1b2-c3d4-7e5f-8a9b-0000000000a1', name: 'Priya', deactivated: false };
const omar = { id: '0190a1b2-c3d4-7e5f-8a9b-0000000000a2', name: 'Omar', deactivated: false };
const nda = '0190a1b2-c3d4-7e5f-8a9b-0000000000d1';
const offer = '0190a1b2-c3d4-7e5f-8a9b-0000000000d2';

describe('the warning before a move takes people off a limited document', () => {
  it('names who loses access to a manager of the document', () => {
    expect(trimWarning([{ id: nda, title: 'NDA.pdf', people: [priya] }], 'Archive')).toEqual({
      question: 'Move anyway?',
      lines: ['Priya will lose access to NDA.pdf.'],
    });
  });

  it('lists several people as people say them', () => {
    expect(
      trimWarning([{ id: nda, title: 'NDA.pdf', people: [omar, priya] }], 'Archive').lines,
    ).toEqual(['Omar and Priya will lose access to NDA.pdf.']);
  });

  it('tells anyone else only that some people won’t see it there, with no names or count', () => {
    expect(trimWarning([{ id: nda, title: 'NDA.pdf', someone: true }], 'Archive')).toEqual({
      question: 'Move anyway?',
      lines: ["Some people with access to NDA.pdf won't be able to see it in Archive."],
    });
  });

  it('says one line per document for a folder move', () => {
    expect(
      trimWarning(
        [
          { id: nda, title: 'NDA.pdf', people: [priya] },
          { id: offer, title: 'Offer.pdf', someone: true },
        ],
        'Documents',
      ).lines,
    ).toEqual([
      'Priya will lose access to NDA.pdf.',
      "Some people with access to Offer.pdf won't be able to see it in Documents.",
    ]);
  });
});

describe('reading the api’s refusal of a move that would take people off', () => {
  const refusal = (losingAccess: unknown) => ({
    status: 409,
    code: 'people_would_lose_access',
    title: 'Conflict',
    detail: "Some people with access won't be able to see it there.",
    losingAccess,
  });

  it('answers each document the refusal lists', () => {
    const losing = [
      { id: nda, title: 'NDA.pdf', people: [priya] },
      { id: offer, title: 'Offer.pdf', someone: true },
    ];

    expect(losingAccessOf(refusal(losing))).toEqual(losing);
  });

  it('answers nothing for any other answer', () => {
    expect(losingAccessOf({ code: 'level_too_low', detail: 'No.' })).toBeUndefined();
    expect(losingAccessOf(refusal('not a list'))).toBeUndefined();
    expect(losingAccessOf(undefined)).toBeUndefined();
  });
});
