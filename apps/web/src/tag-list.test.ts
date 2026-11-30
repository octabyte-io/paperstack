import createClient from 'openapi-fetch';
import { describe, expect, it } from 'vitest';
import type { paths } from './lib/api/schema.gen';
import {
  createTag,
  deleteTagConfirm,
  deleteTagOutcome,
  saveTagOutcome,
  tagChanges,
  tagSortOf,
  tagSorts,
  tagsAddress,
  withChanged,
  withCreated,
  withoutTag,
} from './tag-list';

const tag = (id: string, name: string) => ({
  id,
  name,
  color: 'green' as const,
  documentCount: 0,
  createdAt: '2026-10-12T09:00:00.000Z',
});

describe('saving a tag', () => {
  it('answers the tag as created (201) or changed (200)', () => {
    const saved = tag('t1', 'Invoice');

    expect(saveTagOutcome(201, saved)).toEqual({ kind: 'saved', tag: saved });
    expect(saveTagOutcome(200, saved)).toEqual({ kind: 'saved', tag: saved });
  });

  it("says a taken name in the row, with the existing tag's spelling", () => {
    const outcome = saveTagOutcome(409, {
      code: 'tag_name_taken',
      detail: "A tag named 'Invoice' already exists.",
      tag: tag('t1', 'Invoice'),
    });

    expect(outcome).toEqual({
      kind: 'refused',
      note: "A tag named 'Invoice' already exists.",
      taken: tag('t1', 'Invoice'),
    });
  });

  it('says what is wrong with the name when the api refuses it', () => {
    const outcome = saveTagOutcome(400, {
      code: 'validation_failed',
      detail: 'One field needs fixing.',
      errors: [{ field: 'name', message: "Tag name can't be empty." }],
    });

    expect(outcome).toEqual({ kind: 'refused', note: "Tag name can't be empty." });
  });

  it('says so when the tag is gone', () => {
    expect(
      saveTagOutcome(404, {
        code: 'tag_not_found',
        detail: 'This tag does not exist or you cannot see it.',
      }),
    ).toEqual({ kind: 'refused', note: 'This tag does not exist or you cannot see it.' });
  });

  it('says the role may not when refused, and server trouble otherwise', () => {
    expect(
      saveTagOutcome(403, { code: 'not_allowed', detail: "Your role doesn't allow this." }),
    ).toEqual({ kind: 'refused', note: "Your role doesn't allow this." });
    expect(saveTagOutcome(0, undefined)).toEqual({
      kind: 'refused',
      note: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});

describe('creating a tag', () => {
  it('posts the tidied name and the color once, and answers what came of it', async () => {
    const sent: unknown[] = [];
    const client = createClient<paths>({
      baseUrl: 'http://paperstack.test',
      fetch: async (request) => {
        sent.push([`${request.method} ${request.url}`, await request.json()]);
        return Response.json(tag('t1', 'Paid invoice'), { status: 201 });
      },
    });

    expect(await createTag('  Paid   invoice ', 'green', client)).toEqual({
      kind: 'saved',
      tag: tag('t1', 'Paid invoice'),
    });
    expect(sent).toEqual([
      ['POST http://paperstack.test/api/v1/tags', { name: 'Paid invoice', color: 'green' }],
    ]);
  });

  it('says server trouble when the api does not answer', async () => {
    const unreachable = createClient<paths>({
      baseUrl: 'http://paperstack.test',
      fetch: () => Promise.reject(new TypeError('Failed to fetch')),
    });

    expect(await createTag('Invoice', 'green', unreachable)).toEqual({
      kind: 'refused',
      note: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});

describe('the tag list after a create', () => {
  it('shows the new tag first, keeping the rest and the cursor', () => {
    const shown = { items: [tag('t1', 'Acme'), tag('t2', 'Paid')], nextCursor: 'c1' };

    expect(withCreated(shown, tag('t3', 'Invoice'))).toEqual({
      items: [tag('t3', 'Invoice'), tag('t1', 'Acme'), tag('t2', 'Paid')],
      nextCursor: 'c1',
    });
  });
});

describe('the tag list after a change', () => {
  it('shows the changed tag in its place', () => {
    const shown = { items: [tag('t1', 'Acme'), tag('t2', 'Paid')], nextCursor: null };

    expect(withChanged(shown, { ...tag('t1', 'Acme Corp'), color: 'blue' })).toEqual({
      items: [{ ...tag('t1', 'Acme Corp'), color: 'blue' }, tag('t2', 'Paid')],
      nextCursor: null,
    });
  });
});

describe('the changes a rename sends', () => {
  const acme = { name: 'Acme Corp', color: 'green' as const };

  it('sends only the name when only it changes', () => {
    expect(tagChanges(acme, 'Acme Inc', 'green')).toEqual({ name: 'Acme Inc' });
  });

  it('sends only the color when only it changes', () => {
    expect(tagChanges(acme, 'Acme Corp', 'red')).toEqual({ color: 'red' });
  });

  it('sends a case-only change of the name', () => {
    expect(tagChanges(acme, 'ACME Corp', 'green')).toEqual({ name: 'ACME Corp' });
  });

  it('sends nothing when the name differs only in spaces the api would trim', () => {
    expect(tagChanges(acme, '  Acme   Corp ', 'green')).toBeUndefined();
  });
});

describe('sorting the tag list', () => {
  it('offers Name A–Z, Most used and Newest, in that order', () => {
    expect(tagSorts).toEqual([
      { sort: 'name', label: 'Name A–Z' },
      { sort: 'most_used', label: 'Most used' },
      { sort: 'newest', label: 'Newest' },
    ]);
  });

  it('reads the sort from the address, Name A–Z when missing or unknown', () => {
    expect(['most_used', 'newest', 'name', undefined, 'color', ['newest']].map(tagSortOf)).toEqual([
      'most_used',
      'newest',
      'name',
      'name',
      'name',
      'name',
    ]);
  });

  it('puts the search and the sort in the Tags page address, leaving out the defaults', () => {
    expect(tagsAddress({ search: '', sort: 'name' })).toBe('/tags');
    expect(tagsAddress({ search: '', sort: 'most_used' })).toBe('/tags?sort=most_used');
    expect(tagsAddress({ search: 'a&b', sort: 'name' })).toBe('/tags?q=a%26b');
    expect(tagsAddress({ search: 'acme', sort: 'newest' })).toBe('/tags?q=acme&sort=newest');
  });
});

describe('deleting a tag', () => {
  it('asks first, saying how many documents lose the tag and that they stay', () => {
    expect(deleteTagConfirm({ name: 'Acme', documentCount: 12 })).toEqual({
      question: "Delete the tag 'Acme'?",
      description:
        "It will be removed from 12 documents. The documents stay. This can't be undone.",
    });
    expect(deleteTagConfirm({ name: 'Invoice', documentCount: 1 }).description).toBe(
      "It will be removed from 1 document. The document stays. This can't be undone.",
    );
  });

  it('says so when the tag is on no documents', () => {
    expect(deleteTagConfirm({ name: 'Draft', documentCount: 0 })).toEqual({
      question: "Delete the tag 'Draft'?",
      description: "It isn't on any documents. This can't be undone.",
    });
  });

  it('takes the deleted tag out of the list', () => {
    const shown = { items: [tag('t1', 'Acme'), tag('t2', 'Draft')], nextCursor: 'c' };

    expect(withoutTag(shown, 't1')).toEqual({ items: [tag('t2', 'Draft')], nextCursor: 'c' });
  });

  it('counts a tag already gone as deleted, and says why anything else failed', () => {
    const problem = (code: string, detail: string) => ({
      type: 'about:blank',
      title: 'Problem',
      status: 400,
      code,
      detail,
    });

    expect(deleteTagOutcome(204, undefined)).toEqual({ kind: 'deleted' });
    expect(deleteTagOutcome(404, problem('tag_not_found', 'Gone.'))).toEqual({ kind: 'deleted' });
    expect(deleteTagOutcome(403, problem('not_allowed', 'You may not do this.'))).toEqual({
      kind: 'failed',
      note: 'Not deleted. You may not do this.',
    });
    expect(deleteTagOutcome(0, undefined)).toMatchObject({ kind: 'failed' });
    expect(
      deleteTagOutcome(429, problem('rate_limited', 'Too many requests. Try again in 5 seconds.')),
    ).toEqual({ kind: 'failed', note: 'Not deleted. Too many requests. Try again in 5 seconds.' });
  });
});
