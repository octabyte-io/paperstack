// Undoing an Automatic fill with AI's `undo` call, on the SDK's test environment against the fake
// AI server (see `GLOSSARY.md`): the section puts the value back on the document as the person (a
// title to the one it replaced, a description or a field emptied, a tag taken off), then the call
// records the line undone, by them, and its value counts as rejected: never filled in or suggested
// again on that document, after "Suggest again" or on a new version. It refuses a line changed
// since, one undone already, and anyone who may not edit the document, changing nothing; a
// document hidden from plugins reads as an unknown one.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  fakeSettings,
  fieldsOf,
  invoiceAnswer,
  newVersion,
  slow,
  startAi,
  suggest,
  suggestionsOf,
  tagNamesOf,
  tagsOf,
  undo,
  upload,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';

/** The invoice's answer: a title, a description, the tag "acme" and a Total. */
const answer = {
  ...invoiceAnswer,
  tags: ['acme'],
  fields: [{ field: 'Total', values: ['1200.00'] }],
};

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer });
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

const invoiceText = 'INVOICE 1042\nAcme Corporation\nTotal due: 1,200.00 EUR';

/** One filled line as the `suggestions` call answers it, as far as these tests read it. */
interface Line {
  readonly id: string;
  readonly kind: string;
  readonly value: string;
  readonly state: string;
  readonly changedSince: unknown;
  readonly decidedBy: unknown;
}

/** The filled lines of document `id`, as `as` (the Owner when left out) is answered them. */
const filledOf = async (ps: TestEnvironment, id: string, as = ps.person) =>
  ((await suggestionsOf(ps, id, as)) as unknown as { filled: Line[] }).filled;

/** The filled line of `kind` on document `id`. */
async function lineOf(ps: TestEnvironment, id: string, kind: string): Promise<Line> {
  const found = (await filledOf(ps, id)).find((each) => each.kind === kind);
  if (found === undefined) throw new Error(`No filled ${kind}.`);
  return found;
}

/**
 * AI on the fake with all four features filling, the tag "acme" and the field Total, the invoice
 * uploaded and filled; Ali, a Member, to undo.
 */
async function filledInvoice() {
  const ps = await startAi({
    settings: {
      ...fakeSettings(fake.address),
      title: 'fill',
      description: 'fill',
      tags: 'fill',
      fields: 'fill',
    },
  });
  const acme = (await ps.person.tags.create({ body: { name: 'acme', color: 'green' } })).id;
  const total = (await ps.person.fields.create({ body: { name: 'Total', type: 'number' } })).id;
  const id = await upload(ps, 'invoice-1042.pdf');
  ps.setText(id, invoiceText);
  await ps.settle();
  const ali = await ps.addPerson({ name: 'Ali Khan', role: 'member' });
  return { ps, id, acme, total, ali, [Symbol.asyncDispose]: () => ps[Symbol.asyncDispose]() };
}

/** Document `id` as the Owner sees it: title, description, tag names, Total. */
async function documentOf(ps: TestEnvironment, id: string, total: string) {
  const document = await ps.person.documents.get({ path: { id } });
  return {
    title: document.title,
    description: document.description,
    tags: await tagNamesOf(ps, id),
    total: document.values.find(({ fieldId }) => fieldId === total)?.value ?? null,
  };
}

/** Puts every filled value of the invoice back as `as`, as the section's Undo writes it. */
async function putBack(
  as: TestEnvironment['person'],
  { id, acme, total }: { id: string; acme: string; total: string },
) {
  await as.documents.update({ path: { id }, body: { title: 'invoice-1042', description: '' } });
  await as.documents.removeTag({ path: { id, tagId: acme } });
  await as.documents.clearFieldValue({ path: { id, fieldId: total } });
}

const refusalOf = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

describe('AI’s undo call', slow, () => {
  it('records each line undone by who clicked, once its value is put back', async () => {
    await using invoice = await filledInvoice();
    const { ps, id, acme, total, ali } = invoice;
    const lines = await filledOf(ps, id);
    expect(lines.map(({ kind, state }) => [kind, state])).toEqual([
      ['title', 'filled'],
      ['description', 'filled'],
      ['tag', 'filled'],
      ['field', 'filled'],
    ]);

    await putBack(ali, { id, acme, total });
    for (const line of lines) await undo(ps, id, line.id, ali);

    expect(await documentOf(ps, id, total)).toEqual({
      title: 'invoice-1042',
      description: '',
      tags: [],
      total: null,
    });
    expect(await filledOf(ps, id, ali)).toMatchObject(
      lines.map(({ kind, value }) => ({
        kind,
        value,
        state: 'undone',
        changedSince: false,
        decidedBy: { you: true, name: 'Ali Khan' },
      })),
    );
    expect((await lineOf(ps, id, 'title')).decidedBy).toEqual({ you: false, name: 'Ali Khan' });
  });

  it('refuses a line still holding the AI’s value, or changed since, changing nothing', async () => {
    await using invoice = await filledInvoice();
    const { ps, id, ali } = invoice;
    const title = await lineOf(ps, id, 'title');

    expect(await refusalOf(undo(ps, id, title.id, ali))).toMatchObject({
      code: 'plugin_call_failed',
      detail: 'Put the title back first.',
    });
    await ps.person.documents.update({ path: { id }, body: { title: 'Typed by Omar' } });
    expect(await refusalOf(undo(ps, id, title.id, ali))).toMatchObject({
      code: 'plugin_call_failed',
      detail: 'The title was changed since, so it can’t be undone here.',
    });

    const now = await lineOf(ps, id, 'title');
    expect(now.state).toBe('filled');
    expect(now.changedSince).toBe(true);
  });

  it('leaves a line someone already undid alone, and says so', async () => {
    await using invoice = await filledInvoice();
    const { ps, id, acme, total, ali } = invoice;
    const tag = await lineOf(ps, id, 'tag');
    await putBack(ali, { id, acme, total });
    await undo(ps, id, tag.id, ali);

    expect(await refusalOf(undo(ps, id, tag.id))).toMatchObject({
      code: 'plugin_call_failed',
      detail: 'Someone already undid this.',
    });
    expect((await lineOf(ps, id, 'tag')).decidedBy).toEqual({ you: false, name: 'Ali Khan' });
  });

  it('refuses a Viewer, and changes nothing', async () => {
    await using invoice = await filledInvoice();
    const { ps, id, acme, total } = invoice;
    const viewer = await ps.addPerson({ name: 'Vera Lind', role: 'viewer' });
    const tag = await lineOf(ps, id, 'tag');
    await putBack(ps.person, { id, acme, total });

    expect(await refusalOf(undo(ps, id, tag.id, viewer))).toMatchObject({ code: 'not_allowed' });
    expect((await lineOf(ps, id, 'tag')).state).toBe('filled');
  });

  it('answers a document hidden from plugins as an unknown one', async () => {
    await using invoice = await filledInvoice();
    const { ps, id, acme, total } = invoice;
    const tag = await lineOf(ps, id, 'tag');
    await putBack(ps.person, { id, acme, total });
    await ps.person.access.setDocumentLimited({ path: { id }, body: { limited: true } });

    expect(await refusalOf(undo(ps, id, tag.id))).toMatchObject({ code: 'document_not_found' });
    expect(await refusalOf(undo(ps, crypto.randomUUID(), tag.id))).toMatchObject({
      code: 'document_not_found',
    });
  });
});

describe('an undone value', slow, () => {
  it('is never filled in or suggested again, after Suggest again or on a new version', async () => {
    await using invoice = await filledInvoice();
    const { ps, id, acme, total, ali } = invoice;
    await putBack(ali, { id, acme, total });
    for (const line of await filledOf(ps, id)) await undo(ps, id, line.id, ali);
    const putBackAs = await documentOf(ps, id, total);

    await suggest(ps, id);
    await ps.settle();
    await newVersion(ps, id, 'invoice-1042.pdf');
    ps.setText(id, `${invoiceText}\n`);
    await ps.settle();

    expect(fake.received).toHaveLength(3);
    expect(await documentOf(ps, id, total)).toEqual(putBackAs);
    const section = (await suggestionsOf(ps, id)) as unknown as {
      suggestions: unknown[];
      filled: Line[];
    };
    expect(section.suggestions).toEqual([]);
    expect(section.filled.map(({ state }) => state)).toEqual([
      'undone',
      'undone',
      'undone',
      'undone',
    ]);
    expect(await tagsOf(ps, id)).toEqual([]);
    expect(await fieldsOf(ps, id)).toEqual([]);
  });
});
