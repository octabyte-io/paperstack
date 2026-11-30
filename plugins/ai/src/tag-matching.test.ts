// AI's tag-name matching rule (see `tag-matching.ts`), through its public interface: which of the
// organization's tags each name the AI suggests is, or that it is a new tag.
import { describe, expect, it } from 'vitest';

import { foldedTagName, matchTagNames, type OrganizationTag } from './tag-matching.js';

const tag = (id: string, name: string, documentCount = 0): OrganizationTag => ({
  id,
  name,
  documentCount,
});

const acme = tag('tag-acme', 'Acme', 3);
const quarter = tag('tag-q3', 'Q3-2026', 1);
const invoice = tag('tag-invoice', 'Invoice', 9);

describe('matching the names the AI suggests to the organization’s tags', () => {
  it('matches ignoring case and spacing, keeping the tag’s id rather than the AI’s spelling', () => {
    expect(matchTagNames(['acme', ' ACME ', 'Acme'], [invoice, acme])).toEqual([
      { kind: 'existing', tagId: 'tag-acme' },
      { kind: 'existing', tagId: 'tag-acme' },
      { kind: 'existing', tagId: 'tag-acme' },
    ]);
  });

  it('also matches with every character that isn’t a letter or digit folded away', () => {
    expect(matchTagNames(['Q3 2026', 'q3-2026', 'Q3_2026', 'Q3/2026!'], [acme, quarter])).toEqual(
      Array.from({ length: 4 }, () => ({ kind: 'existing', tagId: 'tag-q3' })),
    );
  });

  it('keeps Unicode letters and digits when folding', () => {
    const size = tag('tag-size', 'Größe-١٢', 2);
    expect(matchTagNames(['größe ١٢', 'grosse 12', 'Gr-e'], [size])).toEqual([
      { kind: 'existing', tagId: 'tag-size' },
      { kind: 'new', name: 'grosse 12' },
      { kind: 'new', name: 'Gr-e' },
    ]);
  });

  it('prefers a tag matching ignoring case over one matching only once folded', () => {
    const spaced = tag('tag-spaced', 'Q3 2026', 0);
    expect(matchTagNames(['q3 2026', 'Q3-2026', 'q3_2026'], [quarter, spaced])).toEqual([
      { kind: 'existing', tagId: 'tag-spaced' },
      { kind: 'existing', tagId: 'tag-q3' },
      { kind: 'existing', tagId: 'tag-q3' },
    ]);
  });

  it('among tags matching only once folded, takes the most-used, then the first by name', () => {
    const used = tag('tag-used', 'q3.2026', 5);
    const alsoUsed = tag('tag-also-used', 'Q3 / 2026', 5);
    expect(matchTagNames(['Q3_2026'], [quarter, used, alsoUsed])).toEqual([
      { kind: 'existing', tagId: 'tag-also-used' },
    ]);
    expect(matchTagNames(['Q3_2026'], [quarter, used])).toEqual([
      { kind: 'existing', tagId: 'tag-used' },
    ]);
  });

  it('leaves plurals, near spellings and names of only punctuation new', () => {
    const dash = tag('tag-dash', '—', 4);
    expect(
      matchTagNames(['Invoices', 'Acme Corp', 'Q3-2025', '!!'], [acme, invoice, dash]),
    ).toEqual([
      { kind: 'new', name: 'Invoices' },
      { kind: 'new', name: 'Acme Corp' },
      { kind: 'new', name: 'Q3-2025' },
      { kind: 'new', name: '!!' },
    ]);
  });

  it('drops empty and over-50-character names and gives new names cleaned, as the AI spelled them', () => {
    const fifty = 'ß'.repeat(50);
    expect(
      matchTagNames(['  ', '', `${fifty}x`, ` ${fifty} `, '  Big   NEW\ttag ', 'acme'], [acme]),
    ).toEqual([
      { kind: 'new', name: fifty },
      { kind: 'new', name: 'Big NEW tag' },
      { kind: 'existing', tagId: 'tag-acme' },
    ]);
  });

  it('matches nothing when the organization has no tags', () => {
    expect(matchTagNames(['Acme'], [])).toEqual([{ kind: 'new', name: 'Acme' }]);
  });
});

describe('the folded form of a tag name', () => {
  it('is the name in lower case with only its letters and digits', () => {
    expect(foldedTagName('  Q3 – 2026_Größe! ')).toBe('q32026größe');
    expect(foldedTagName('Größe')).toBe('größe');
    expect(foldedTagName('— _ —')).toBe('');
  });
});
