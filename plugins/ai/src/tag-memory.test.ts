// AI's memory of tags on one document, on the SDK's test environment against the fake AI server: a
// tag a person decided on a document (rejected, or accepted and later taken off by hand) is never
// suggested there again by a later run, whatever "Suggest again" or a new current version the run
// comes from, in any spelling that matches. A later run replaces only the waiting tag suggestions;
// each document is judged on its own.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  type AnsweredTag,
  decide,
  fakeSettings,
  invoiceAnswer,
  newVersion,
  slow,
  startAi,
  suggest,
  suggestedUpload,
  tagsOf,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

/** The fake answers the invoice with the tags `tags`. */
const answerTags = (tags: readonly string[]) => {
  fake.answerWith({ answer: { ...invoiceAnswer, tags: [...tags] } });
};

/** AI on the fake, with the tag "invoice" made; answers its id. */
async function started() {
  const ps = await startAi({ settings: fakeSettings(fake.address) });
  const { id: invoiceId } = await ps.person.tags.create({ body: { name: 'invoice' } });
  return Object.assign(ps, { invoiceId });
}

/** "Suggest again" on document `id`, once OCR handed in newer words for it. */
async function suggestAgain(ps: TestEnvironment, id: string, tags: readonly string[]) {
  ps.setPluginText(id, 'ocr', `Words OCR read ${crypto.randomUUID()}`);
  await ps.settle();
  answerTags(tags);
  await suggest(ps, id);
  await ps.settle();
}

/** Each of `tags` as `name (state)`, in the section's order. */
const shown = (tags: readonly AnsweredTag[]) =>
  tags.map((each) => `${each.name}${each.new ? ' new' : ''} (${each.state})`);

/** The tag suggestion of document `id` named `name`. */
async function tagNamed(ps: TestEnvironment, id: string, name: string) {
  const found = (await tagsOf(ps, id)).find((each) => each.name === name);
  if (found === undefined) throw new Error(`No tag suggestion named ${name}.`);
  return found;
}

describe('AI’s memory of tags decided on a document', slow, () => {
  it('never suggests a rejected existing tag again after “Suggest again”', async () => {
    await using ps = await started();
    answerTags(['invoice', 'acme']);
    const id = await suggestedUpload(ps);
    await decide(ps, id, { reject: [(await tagNamed(ps, id, 'invoice')).id] });

    await suggestAgain(ps, id, ['invoice', 'acme']);

    expect(shown(await tagsOf(ps, id))).toEqual(['invoice (rejected)', 'acme new (suggested)']);
  });

  it('never suggests a rejected new name again in another spelling that matches', async () => {
    await using ps = await started();
    answerTags(['Q3-2026']);
    const id = await suggestedUpload(ps);
    await decide(ps, id, { reject: [(await tagNamed(ps, id, 'Q3-2026')).id] });

    await suggestAgain(ps, id, ['Q3 2026', 'q3_2026', 'acme']);

    expect(shown(await tagsOf(ps, id))).toEqual(['Q3-2026 new (rejected)', 'acme new (suggested)']);
  });

  it('never suggests again a tag accepted, then taken off the document by hand', async () => {
    await using ps = await started();
    answerTags(['invoice', 'Q3-2026']);
    const id = await suggestedUpload(ps);
    const [invoice, q3] = await tagsOf(ps, id);
    const made = await ps.person.tags.create({ body: { name: 'Q3-2026' } });
    for (const tagId of [ps.invoiceId, made.id]) {
      await ps.person.documents.addTag({ path: { id, tagId } });
    }
    await decide(ps, id, {
      accept: [
        { id: invoice?.id ?? '', tagId: ps.invoiceId },
        { id: q3?.id ?? '', tagId: made.id },
      ],
    });
    for (const tagId of [ps.invoiceId, made.id]) {
      await ps.person.documents.removeTag({ path: { id, tagId } });
    }

    await suggestAgain(ps, id, ['invoice', 'q3 2026', 'acme']);

    expect(shown(await tagsOf(ps, id))).toEqual([
      'invoice (accepted)',
      'Q3-2026 new (accepted)',
      'acme new (suggested)',
    ]);
  });

  it('never suggests again a tag rejected while the provider was answering', async () => {
    await using ps = await started();
    answerTags(['invoice', 'acme']);
    const id = await suggestedUpload(ps);
    ps.setPluginText(id, 'ocr', 'Words OCR read');
    await ps.settle();
    let release = () => {};
    const heldUntil = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.answerWith({ answer: { ...invoiceAnswer, tags: ['invoice', 'acme'] }, heldUntil });
    await suggest(ps, id);
    const settled = ps.settle();
    await fake.untilReceived(2);

    await decide(ps, id, { reject: [(await tagNamed(ps, id, 'invoice')).id] });
    release();
    await settled;

    expect(shown(await tagsOf(ps, id))).toEqual(['invoice (rejected)', 'acme new (suggested)']);
  });

  it('remembers on a new current version too, and still keeps 5 of the rest', async () => {
    await using ps = await started();
    answerTags(['invoice']);
    const id = await suggestedUpload(ps);
    await decide(ps, id, { reject: [(await tagNamed(ps, id, 'invoice')).id] });

    answerTags(['invoice', 'a', 'b', 'c', 'd', 'e', 'f']);
    await newVersion(ps, id, 'invoice-1042-v2.pdf');
    ps.setText(id, 'INVOICE 1042 again');
    await ps.settle();

    expect(shown(await tagsOf(ps, id))).toEqual([
      'invoice (rejected)',
      ...['a', 'b', 'c', 'd', 'e'].map((name) => `${name} new (suggested)`),
    ]);
  });

  it('replaces only the waiting tag suggestions, keeping the Added and Not added rows', async () => {
    await using ps = await started();
    answerTags(['invoice', 'Q3-2026', 'acme']);
    const id = await suggestedUpload(ps);
    const [invoice, q3] = await tagsOf(ps, id);
    await ps.person.documents.addTag({ path: { id, tagId: ps.invoiceId } });
    await decide(ps, id, {
      accept: [{ id: invoice?.id ?? '', tagId: ps.invoiceId }],
      reject: [q3?.id ?? ''],
    });

    await suggestAgain(ps, id, ['paid']);

    expect(shown(await tagsOf(ps, id))).toEqual([
      'invoice (accepted)',
      'Q3-2026 new (rejected)',
      'paid new (suggested)',
    ]);
  });

  it('judges each document on its own: a rejection on one leaves another’s alone', async () => {
    await using ps = await started();
    answerTags(['invoice', 'Q3-2026']);
    const rejectedOn = await suggestedUpload(ps);
    const tags = await tagsOf(ps, rejectedOn);
    await decide(ps, rejectedOn, { reject: tags.map(({ id }) => id) });

    const other = await suggestedUpload(ps);

    expect(shown(await tagsOf(ps, other))).toEqual([
      'invoice (suggested)',
      'Q3-2026 new (suggested)',
    ]);
  });
});
