// Deciding AI tag suggestions with AI's `decide` call, on the SDK's test environment against the
// fake AI server (ADR 0123): the section adds an accepted existing tag to the document as the
// person, then records it accepted with the tag it added; a rejection is kept only in AI's own
// row; and Undo or "bring back" sets a decided tag suggestion back to waiting, once the tag is off
// the document again.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  decide,
  fakeSettings,
  invoiceAnswer,
  slow,
  startAi,
  suggestedUpload,
  suggestionsByKind,
  tagsOf,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer: { ...invoiceAnswer, tags: ['invoice', 'Q3-2026'] } });
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

/** AI on the fake, the tag "invoice" made, and the invoice suggested for; answers both ids. */
async function suggestedWithTag() {
  const ps = await startAi({ settings: fakeSettings(fake.address) });
  const tag = await ps.person.tags.create({ body: { name: 'invoice', color: 'red' } });
  const id = await suggestedUpload(ps);
  const [invoice, q3] = await tagsOf(ps, id);
  if (invoice === undefined || q3 === undefined) throw new Error('No tag suggestions.');
  return { ps, id, tagId: tag.id, invoice, q3, [Symbol.asyncDispose]: () => ps.close() };
}

const refusalOf = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

const addTag = (ps: TestEnvironment, id: string, tagId: string, as = ps.person) =>
  as.documents.addTag({ path: { id, tagId } });

const removeTag = (ps: TestEnvironment, id: string, tagId: string) =>
  ps.person.documents.removeTag({ path: { id, tagId } });

describe('AI’s decide call on tags', slow, () => {
  it('records an accepted existing tag with who accepted it, once the tag is on the document', async () => {
    await using setup = await suggestedWithTag();
    const { ps, id, tagId, invoice } = setup;
    const member = await ps.addPerson({ name: 'Ali Khan', role: 'member' });

    await addTag(ps, id, tagId, member);
    await decide(ps, id, { accept: [{ id: invoice.id, tagId }] }, member);

    expect((await tagsOf(ps, id, member))[0]).toMatchObject({
      id: invoice.id,
      state: 'accepted',
      name: 'invoice',
      color: 'red',
      decidedBy: { you: true, name: 'Ali Khan' },
    });
  });

  it('refuses to record an accepted tag the document doesn’t carry, and keeps it waiting', async () => {
    await using setup = await suggestedWithTag();
    const { ps, id, tagId, invoice } = setup;

    const refused = await refusalOf(decide(ps, id, { accept: [{ id: invoice.id, tagId }] }));

    expect(refused).toMatchObject({ detail: 'Add the tag to the document first.' });
    expect((await tagsOf(ps, id))[0]?.state).toBe('suggested');
  });

  it('refuses an accepted tag sent without its tag, or with another one', async () => {
    await using setup = await suggestedWithTag();
    const { ps, id, tagId, invoice } = setup;
    const other = await ps.person.tags.create({ body: { name: 'acme', color: 'green' } });
    await addTag(ps, id, other.id);
    const { title } = await suggestionsByKind(ps, id);

    const refusals = await Promise.all([
      refusalOf(decide(ps, id, { accept: [{ id: invoice.id, value: 'invoice' }] })),
      refusalOf(decide(ps, id, { accept: [{ id: invoice.id, tagId: other.id }] })),
      refusalOf(decide(ps, id, { accept: [{ id: title.id, tagId }] })),
    ]);

    expect(refusals.map((each) => (each as { detail: string }).detail)).toEqual([
      'Send the tag added for a tag suggestion.',
      'This suggestion is for another tag.',
      'Send the value written for a title, a description or a field.',
    ]);
    expect((await tagsOf(ps, id))[0]?.state).toBe('suggested');
  });

  it('rejects a tag, new or existing, leaving the document alone', async () => {
    await using setup = await suggestedWithTag();
    const { ps, id, invoice, q3 } = setup;

    await decide(ps, id, { reject: [invoice.id, q3.id] });

    expect((await tagsOf(ps, id)).map(({ state }) => state)).toEqual(['rejected', 'rejected']);
    expect((await ps.person.documents.get({ path: { id } })).tags).toEqual([]);
  });

  it('sets a rejected tag back to waiting', async () => {
    await using setup = await suggestedWithTag();
    const { ps, id, q3 } = setup;
    await decide(ps, id, { reject: [q3.id] });

    await decide(ps, id, { reopen: [q3.id] });

    expect((await tagsOf(ps, id))[1]).toMatchObject({
      state: 'suggested',
      decidedAt: null,
      decidedBy: null,
    });
  });

  it('sets an accepted tag back to waiting once it is off the document, never before', async () => {
    await using setup = await suggestedWithTag();
    const { ps, id, tagId, invoice } = setup;
    await addTag(ps, id, tagId);
    await decide(ps, id, { accept: [{ id: invoice.id, tagId }] });

    const refused = await refusalOf(decide(ps, id, { reopen: [invoice.id] }));
    expect(refused).toMatchObject({ detail: 'Take the tag off the document first.' });
    expect((await tagsOf(ps, id))[0]?.state).toBe('accepted');

    await removeTag(ps, id, tagId);
    await decide(ps, id, { reopen: [invoice.id] });
    expect((await tagsOf(ps, id))[0]?.state).toBe('suggested');
  });

  it('brings back only a decided tag suggestion', async () => {
    await using setup = await suggestedWithTag();
    const { ps, id, invoice } = setup;
    const { title } = await suggestionsByKind(ps, id);
    await decide(ps, id, { reject: [title.id] });

    const refusals = await Promise.all([
      refusalOf(decide(ps, id, { reopen: [invoice.id] })),
      refusalOf(decide(ps, id, { reopen: [title.id] })),
      refusalOf(decide(ps, id, { reopen: [invoice.id], reject: [invoice.id] })),
    ]);

    expect(refusals.map((each) => (each as { detail: string }).detail)).toEqual([
      'This suggestion is waiting already.',
      'Only a tag suggestion can be brought back.',
      'Decide each suggestion once.',
    ]);
  });

  it('records an accepted new tag with the tag added, shown in its name and colour', async () => {
    await using setup = await suggestedWithTag();
    const { ps, id, q3 } = setup;
    const made = await ps.person.tags.create({ body: { name: 'Q3-2026', color: 'teal' } });
    await addTag(ps, id, made.id);

    await decide(ps, id, { accept: [{ id: q3.id, tagId: made.id }] });

    expect((await tagsOf(ps, id))[1]).toMatchObject({
      id: q3.id,
      state: 'accepted',
      tagId: made.id,
      name: 'Q3-2026',
      color: 'teal',
    });
  });
});

/** What AI's `match-tag` call answers for tag suggestion `suggestionId` of document `documentId`. */
const matchTag = (ps: TestEnvironment, documentId: string, suggestionId: string) =>
  ps.plugin.call('match-tag', { documentId, input: { id: suggestionId }, as: ps.person });

describe('AI’s match-tag call', slow, () => {
  it('matches a new tag again to today’s tags, in any spelling that matches', async () => {
    await using setup = await suggestedWithTag();
    const { ps, id, q3 } = setup;

    expect(await matchTag(ps, id, q3.id)).toEqual({ tagId: null });

    const made = await ps.person.tags.create({ body: { name: 'q3 2026' } });
    expect(await matchTag(ps, id, q3.id)).toEqual({ tagId: made.id });
  });

  it('answers an existing tag’s own tag, and refuses a suggestion not of the document', async () => {
    await using setup = await suggestedWithTag();
    const { ps, id, tagId, invoice } = setup;

    expect(await matchTag(ps, id, invoice.id)).toEqual({ tagId });
    const refused = await refusalOf(matchTag(ps, id, crypto.randomUUID()));
    expect(refused).toMatchObject({ detail: 'This suggestion no longer exists.' });
  });
});
