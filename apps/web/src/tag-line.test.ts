import { describe, expect, it } from 'vitest';
import { tagLine } from './tag-line';

const tag = (name: string) => ({ id: name, name, color: 'gray' as const });
const invoice = tag('Invoice');
const acme = tag('Acme');
const draft = tag('Draft');

describe('tagLine', () => {
  it('shows nothing for a document with no tags', () => {
    expect(tagLine([], { chipWidths: [], room: 300, moreWidth: 30, gap: 4 })).toEqual({
      shown: [],
      more: null,
    });
  });

  it('shows every chip when they all fit, with no "+n"', () => {
    const line = tagLine([acme, invoice], {
      chipWidths: [50, 60],
      room: 114,
      moreWidth: 30,
      gap: 4,
    });

    expect(line).toEqual({ shown: [acme, invoice], more: null });
  });

  it('shows the chips that fit, then "+n" naming the hidden tags on hover', () => {
    const line = tagLine([acme, draft, invoice], {
      chipWidths: [50, 60, 70],
      room: 150,
      moreWidth: 30,
      gap: 4,
    });

    expect(line).toEqual({ shown: [acme, draft], more: { label: '+1', title: 'Invoice' } });
  });

  it('keeps room for the "+n" chip, so a chip that fits alone still gives way to it', () => {
    // Acme and Draft fit side by side (114), but not with "+1" after them (148).
    const line = tagLine([acme, draft, invoice], {
      chipWidths: [50, 60, 70],
      room: 120,
      moreWidth: 30,
      gap: 4,
    });

    expect(line).toEqual({ shown: [acme], more: { label: '+2', title: 'Draft, Invoice' } });
  });

  it('shows only "+n" when not even one chip fits beside it', () => {
    const line = tagLine([acme, invoice], {
      chipWidths: [80, 90],
      room: 60,
      moreWidth: 30,
      gap: 4,
    });

    expect(line).toEqual({ shown: [], more: { label: '+2', title: 'Acme, Invoice' } });
  });

  it('shows every chip until the room is measured, the line clipping what overflows', () => {
    expect(tagLine([acme, invoice], null)).toEqual({ shown: [acme, invoice], more: null });
  });
});
