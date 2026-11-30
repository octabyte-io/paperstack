import createClient from 'openapi-fetch';
import { describe, expect, it } from 'vitest';
import type { paths } from './lib/api/schema.gen';
import { findMatchingTags } from './document-tags';
import { filterFieldKey, filterMenu, filterPlaceholder } from './tag-filter-field';
import type { DocumentTag } from './tag-line';

const acme = { id: 't1', name: 'Acme', color: 'blue' } as const;
const invoice = { id: 't2', name: 'Invoice', color: 'green' } as const;
const tax = { id: 't3', name: 'Tax', color: 'red' } as const;

const listed = (...tags: DocumentTag[]) => ({
  items: tags.map((tag) => ({ ...tag, documentCount: 1, createdAt: '2026-10-01T09:00:00.000Z' })),
  nextCursor: null,
});

/** A fake api whose tag list answers with `tags`, recording what was sent. */
function clientListing(tags: DocumentTag[], sent: string[] = []) {
  return createClient<paths>({
    baseUrl: 'http://paperstack.test',
    fetch: (request) => {
      sent.push(`${request.method} ${request.url}`);
      return Promise.resolve(Response.json(listed(...tags)));
    },
  });
}

const unreachable = createClient<paths>({
  baseUrl: 'http://paperstack.test',
  fetch: () => Promise.reject(new TypeError('fetch failed')),
});

describe('the tags the filter field suggests while typing', () => {
  it('asks the tag list for what was typed and leaves out the tags already chosen', async () => {
    const sent: string[] = [];

    const found = await findMatchingTags(' ac ', [invoice], clientListing([acme, invoice], sent));

    expect(found).toEqual({ kind: 'found', tags: [acme] });
    expect(sent).toEqual(['GET http://paperstack.test/api/v1/tags?q=ac&limit=9']);
  });

  it('lists the first tags by name for an empty field, at most 8', async () => {
    const sent: string[] = [];
    const many = Array.from({ length: 9 }, (_, index) => ({ ...tax, id: `n${String(index)}` }));

    const found = await findMatchingTags('', [], clientListing(many, sent));

    expect(found).toEqual({ kind: 'found', tags: many.slice(0, 8) });
    expect(sent).toEqual(['GET http://paperstack.test/api/v1/tags?limit=8']);
  });

  it('says so when the tags could not be listed', async () => {
    expect(await findMatchingTags('ac', [], unreachable)).toEqual({
      kind: 'failed',
      message:
        "Tags couldn't be listed. PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});

describe('the filter field suggestions menu', () => {
  it('heads the first tag "Show documents with this tag"', () => {
    expect(filterMenu({ typed: '', chosen: 0, tags: [acme] })).toEqual({
      header: 'Show documents with this tag',
      tags: [acme],
    });
  });

  it('heads later tags "Narrow down: documents must have every tag"', () => {
    expect(filterMenu({ typed: 'ac', chosen: 1, tags: [acme] })).toEqual({
      header: 'Narrow down: documents must have every tag',
      tags: [acme],
    });
  });

  it('says "No more tags" when every tag is chosen', () => {
    expect(filterMenu({ typed: '', chosen: 2, tags: [] })).toMatchObject({
      tags: [],
      note: 'No more tags',
    });
  });

  it('says "No matching tags" when nothing matches what was typed', () => {
    expect(filterMenu({ typed: 'zz', chosen: 1, tags: [] })).toMatchObject({
      note: 'No matching tags',
    });
  });

  it('says "No tags yet" when the organization has none', () => {
    expect(filterMenu({ typed: '', chosen: 0, tags: [] })).toMatchObject({ note: 'No tags yet' });
  });

  it('offers no more tags once tags and field conditions together make 10', () => {
    expect(filterMenu({ typed: '', chosen: 6, conditions: 4, tags: [acme] })).toMatchObject({
      header: 'Narrow down: documents must have every tag',
      tags: [],
      note: 'A filter can have at most 10 tags and field conditions together',
    });
  });

  it('offers no more tags once 10 are chosen, the most a filter can have', () => {
    expect(filterMenu({ typed: '', chosen: 10, tags: [acme] })).toMatchObject({
      tags: [],
      note: 'A filter can have at most 10 tags',
    });
  });
});

describe('the filter field placeholder', () => {
  it('reads "Filter by tag or field…" when empty and "Add a tag or field…" once anything is in the filter', () => {
    expect(filterPlaceholder(0)).toBe('Filter by tag or field…');
    expect(filterPlaceholder(1)).toBe('Add a tag or field…');
  });
});

describe('keys in the filter field', () => {
  const field = { typed: '', matches: [acme, tax], active: 0, chosen: [invoice, acme] };

  it('takes the last chosen tag out with Backspace in the empty field', () => {
    expect(filterFieldKey('Backspace', field)).toEqual({ kind: 'remove', tag: acme });
  });

  it('takes the last chip out with Backspace, a field condition after the tags', () => {
    const condition = { fieldId: 'f1', condition: 'filled', value: undefined } as const;
    const withCondition = { ...field, conditions: [condition] };

    expect(filterFieldKey('Backspace', withCondition)).toEqual({
      kind: 'removeCondition',
      condition,
    });
    expect(filterFieldKey('Backspace', { ...withCondition, chosen: [] })).toEqual({
      kind: 'removeCondition',
      condition,
    });
    expect(filterFieldKey('Backspace', { ...withCondition, typed: 'a' })).toEqual({ kind: 'none' });
  });

  it('just types with Backspace while something is typed, or when nothing is chosen', () => {
    expect(filterFieldKey('Backspace', { ...field, typed: 'a' })).toEqual({ kind: 'none' });
    expect(filterFieldKey('Backspace', { ...field, chosen: [] })).toEqual({ kind: 'none' });
  });

  it('moves with ↑ and ↓ and chooses the suggestion moved to with Enter', () => {
    expect(filterFieldKey('ArrowDown', field)).toEqual({ kind: 'move', active: 1 });
    expect(filterFieldKey('ArrowDown', { ...field, active: 1 })).toEqual({
      kind: 'move',
      active: 1,
    });
    expect(filterFieldKey('Enter', { ...field, active: 1 })).toEqual({ kind: 'add', tag: tax });
  });

  it('closes the suggestions with Esc', () => {
    expect(filterFieldKey('Escape', field)).toEqual({ kind: 'close' });
  });
});
