// Deciding AI suggestions with AI's `decide` call, on the SDK's test environment against the fake AI
// server (ADR 0123): the section writes an accepted value to the document as the person, then
// records it accepted with the text it wrote; a rejection is kept only in AI's own
// row. A decided suggestion is never offered again, and a waiting one equal to the document's
// current value counts as used. PaperStack checks the person may edit the document first.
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
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer: invoiceAnswer });
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

const startOnFake = () => startAi({ settings: fakeSettings(fake.address) });

/** Sets document `id`'s title (and description) as `as`, as the section's Accept writes it. */
const write = (
  as: TestEnvironment['person'],
  id: string,
  body: { title?: string; description?: string },
) => as.documents.update({ path: { id }, body });

const refusalOf = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

describe('AI’s decide call', slow, () => {
  it('records an accepted title with the value written and who accepted it', async () => {
    await using ps = await startOnFake();
    const id = await suggestedUpload(ps);
    const member = await ps.addPerson({ name: 'Ali Khan', role: 'member' });
    const { title } = await suggestionsByKind(ps, id);

    await write(member, id, { title: title.value });
    await decide(ps, id, { accept: [{ id: title.id, value: title.value }] }, member);

    expect((await suggestionsByKind(ps, id, member)).title).toMatchObject({
      state: 'accepted',
      value: invoiceAnswer.title,
      edited: false,
      decidedBy: { you: true, name: 'Ali Khan' },
    });
    expect((await suggestionsByKind(ps, id)).title.decidedBy).toEqual({
      you: false,
      name: 'Ali Khan',
    });
  });

  it('records the text written, and that it was edited before accepting', async () => {
    await using ps = await startOnFake();
    const id = await suggestedUpload(ps);
    const { title } = await suggestionsByKind(ps, id);

    await write(ps.person, id, { title: 'Invoice 1042 from Acme Corp' });
    await decide(ps, id, { accept: [{ id: title.id, value: 'Invoice 1042 from Acme Corp' }] });

    expect((await suggestionsByKind(ps, id)).title).toMatchObject({
      state: 'accepted',
      value: 'Invoice 1042 from Acme Corp',
      edited: true,
    });
  });

  it('records the text the section wrote, even when someone changed the title since', async () => {
    await using ps = await startOnFake();
    const id = await suggestedUpload(ps);
    const member = await ps.addPerson({ name: 'Ali Khan', role: 'member' });
    const { title } = await suggestionsByKind(ps, id);

    await write(ps.person, id, { title: 'Invoice 1042 from Acme Corp' });
    await write(member, id, { title: 'Changed in another tab' });
    await decide(ps, id, { accept: [{ id: title.id, value: 'Invoice 1042 from Acme Corp' }] });

    expect((await suggestionsByKind(ps, id)).title).toMatchObject({
      state: 'accepted',
      value: 'Invoice 1042 from Acme Corp',
      edited: true,
    });
  });

  it('records both at once', async () => {
    await using ps = await startOnFake();
    const id = await suggestedUpload(ps);
    const { title, description } = await suggestionsByKind(ps, id);

    await write(ps.person, id, {
      title: invoiceAnswer.title,
      description: invoiceAnswer.description,
    });
    await decide(ps, id, {
      accept: [
        { id: title.id, value: title.value },
        { id: description.id, value: description.value },
      ],
    });

    const decided = await suggestionsByKind(ps, id);
    expect([decided.title.state, decided.description.state]).toEqual(['accepted', 'accepted']);
  });

  it('records a rejection only in its own row, never offered again', async () => {
    await using ps = await startOnFake();
    const id = await suggestedUpload(ps);
    const { description } = await suggestionsByKind(ps, id);

    await decide(ps, id, { reject: [description.id] });

    const document = await ps.person.documents.get({ path: { id } });
    expect(document.description).toBe('');
    expect((await suggestionsByKind(ps, id)).description).toMatchObject({
      state: 'rejected',
      value: invoiceAnswer.description,
      decidedBy: { you: true, name: 'Omar Ali' },
    });
    const { items } = await ps.person.auditLog.list({ query: { activity: ['document.edited'] } });
    expect(items).toEqual([]);
  });

  it('changes nothing for a suggestion already decided, and says so', async () => {
    await using ps = await startOnFake();
    const id = await suggestedUpload(ps);
    const { title, description } = await suggestionsByKind(ps, id);
    await decide(ps, id, { reject: [title.id] });

    const refused = await refusalOf(
      decide(ps, id, {
        accept: [
          { id: title.id, value: title.value },
          { id: description.id, value: description.value },
        ],
      }),
    );

    expect(refused).toMatchObject({
      code: 'plugin_call_failed',
      detail: 'Someone already accepted or rejected this suggestion.',
    });
    const after = await suggestionsByKind(ps, id);
    expect([after.title.state, after.description.state]).toEqual(['rejected', 'suggested']);
  });

  it('refuses a decision naming no suggestion of the document, or one twice', async () => {
    await using ps = await startOnFake();
    const id = await suggestedUpload(ps);
    const other = await suggestedUpload(ps);
    const { title } = await suggestionsByKind(ps, other);

    const refusals = await Promise.all([
      refusalOf(decide(ps, id, {})),
      refusalOf(decide(ps, id, { accept: [{ id: 'not an id', value: 'Invoice' }] })),
      refusalOf(decide(ps, id, { accept: [{ id: title.id }] })),
      refusalOf(decide(ps, id, { reject: ['not an id'] })),
      refusalOf(decide(ps, id, { accept: [{ id: title.id, value: title.value }] })),
      refusalOf(
        decide(ps, other, { accept: [{ id: title.id, value: title.value }], reject: [title.id] }),
      ),
    ]);

    expect(refusals.map((refused) => (refused as { detail: string }).detail)).toEqual([
      'Choose a suggestion to accept or reject.',
      'Send accept as a list of suggestion ids, each with the text written or the tag added.',
      'Send accept as a list of suggestion ids, each with the text written or the tag added.',
      'Send reject as a list of suggestion ids.',
      'This suggestion no longer exists.',
      'Decide each suggestion once.',
    ]);
    expect((await suggestionsByKind(ps, other)).title.state).toBe('suggested');
  });

  it('refuses a Viewer, and changes nothing', async () => {
    await using ps = await startOnFake();
    const id = await suggestedUpload(ps);
    const viewer = await ps.addPerson({ name: 'Vera Lind', role: 'viewer' });
    const { title } = await suggestionsByKind(ps, id);

    const refused = await refusalOf(decide(ps, id, { reject: [title.id] }, viewer));

    expect(refused).toMatchObject({ status: 403, code: 'not_allowed' });
    expect((await suggestionsByKind(ps, id)).title.state).toBe('suggested');
  });

  it('answers a document the person can’t see as an unknown one', async () => {
    await using ps = await startOnFake();
    const id = await suggestedUpload(ps);
    const member = await ps.addPerson({ name: 'Ali Khan', role: 'member' });
    const { title } = await suggestionsByKind(ps, id);
    await ps.person.access.setDocumentLimited({ path: { id }, body: { limited: true } });

    const refused = await refusalOf(decide(ps, id, { reject: [title.id] }, member));

    expect(refused).toMatchObject({ status: 404, code: 'document_not_found' });
  });
});

describe('AI suggestions and hand edits', slow, () => {
  it('counts a waiting suggestion typed by hand as used, by no one', async () => {
    await using ps = await startOnFake();
    const id = await suggestedUpload(ps);

    await write(ps.person, id, { title: invoiceAnswer.title });

    expect((await suggestionsByKind(ps, id)).title).toMatchObject({
      state: 'accepted',
      edited: false,
      decidedBy: null,
    });
    await write(ps.person, id, { title: 'Something else' });
    expect((await suggestionsByKind(ps, id)).title.state).toBe('accepted');
  });

  it('keeps a waiting suggestion beside a title changed by hand', async () => {
    await using ps = await startOnFake();
    const id = await suggestedUpload(ps);

    await write(ps.person, id, { title: 'My own title' });

    expect((await suggestionsByKind(ps, id)).title.state).toBe('suggested');
  });

  it('never offers an accepted suggestion again after a later hand edit', async () => {
    await using ps = await startOnFake();
    const id = await suggestedUpload(ps);
    const { title } = await suggestionsByKind(ps, id);
    await write(ps.person, id, { title: title.value });
    await decide(ps, id, { accept: [{ id: title.id, value: title.value }] });

    await write(ps.person, id, { title: 'Changed later' });

    expect((await suggestionsByKind(ps, id)).title).toMatchObject({
      state: 'accepted',
      value: invoiceAnswer.title,
    });
  });
});
