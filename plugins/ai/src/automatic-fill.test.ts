// Automatic fill of a title and a description (see `GLOSSARY.md`), on the SDK's test environment
// against the fake AI server: with Title or Description set to "Fill in automatically", AI writes
// the value itself, through its own token, but only into what is still empty, checked again just
// before each write: a title still the one PaperStack made from the file name, an empty
// description. What it may not write waits as an ordinary suggestion, as does a value whose write
// fails; a run whose version is no longer current writes nothing, nor does one whose document went
// to the trash. Each fill is kept as a `filled` line, which the section shows.
import type { HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';
import {
  createTestEnvironment,
  type TestEnvironment,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import manifest from '../manifest.json' with { type: 'json' };
import {
  fakeSettings,
  invoiceAnswer,
  newVersion,
  slow,
  startAi,
  suggest,
  suggestionsOf,
  upload,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';
import { type FetchedDocument, fillAutomatically, titleFrom } from './automatic-fill.js';
import ai from './index.js';
import { settingsOf } from './setup.js';

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer: invoiceAnswer });
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

/** Both Title and Description set to Fill in automatically, on the fake. */
const filling = { title: 'fill', description: 'fill' };

/** AI on the fake, Title and Description on Fill in automatically, with `settings` on top. */
const started = (settings: Record<string, string | boolean> = {}) =>
  startAi({ settings: { ...fakeSettings(fake.address), ...filling, ...settings } });

const invoiceText = 'INVOICE 1042\nAcme Corporation\nTotal due: 1,200.00 EUR';

/** Uploads "invoice-1042.pdf" and has its words read, leaving AI's run to the next settle. */
async function uploaded(ps: TestEnvironment): Promise<string> {
  const id = await upload(ps, 'invoice-1042.pdf');
  ps.setText(id, invoiceText);
  return id;
}

/** The document's title and description now. */
async function valuesOf(ps: TestEnvironment, id: string) {
  const { title, description } = await ps.person.documents.get({ path: { id } });
  return { title, description };
}

/** The `suggestions` call's answer on document `id`, as far as these tests read it. */
const sectionOf = async (ps: TestEnvironment, id: string) =>
  (await suggestionsOf(ps, id)) as unknown as {
    suggestions: { kind: string; value: string; state: string }[];
    filled: {
      kind: string;
      value: string;
      was: string | null;
      versionNumber: number;
      changedSince: boolean;
    }[];
  };

/** The waiting title and description suggestions of document `id`, by kind. */
const waitingOf = async (ps: TestEnvironment, id: string) =>
  Object.fromEntries(
    (await sectionOf(ps, id)).suggestions
      .filter(({ state }) => state === 'suggested')
      .map(({ kind, value }) => [kind, value]),
  );

/** A promise held until `release` is called, for the fake to answer then. */
function held() {
  let release = () => {};
  const until = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    until,
    release: () => {
      release();
    },
  };
}

describe('Automatic fill', slow, () => {
  it('replaces a file-name title and fills an empty description, as the AI plugin', async () => {
    await using ps = await started();
    const id = await uploaded(ps);
    await ps.settle();

    expect(await valuesOf(ps, id)).toEqual({
      title: invoiceAnswer.title,
      description: invoiceAnswer.description,
    });
    expect(await waitingOf(ps, id)).toEqual({});
    expect((await sectionOf(ps, id)).filled).toMatchObject([
      { kind: 'title', value: invoiceAnswer.title, was: 'invoice-1042', changedSince: false },
      { kind: 'description', value: invoiceAnswer.description, was: null, changedSince: false },
    ]);
    const { items } = await ps.person.auditLog.list({ query: { activity: ['document.edited'] } });
    expect(items.map(({ doer }) => doer.kind)).toEqual(['plugin', 'plugin']);
  });

  it('keeps a typed title and a written description, their AI values waiting', async () => {
    await using ps = await started();
    const id = await uploaded(ps);
    await ps.person.documents.update({
      path: { id },
      body: { title: 'Acme March', description: 'Paid by card.' },
    });
    await ps.settle();

    expect(await valuesOf(ps, id)).toEqual({ title: 'Acme March', description: 'Paid by card.' });
    expect(await waitingOf(ps, id)).toEqual({
      title: invoiceAnswer.title,
      description: invoiceAnswer.description,
    });
    expect((await sectionOf(ps, id)).filled).toEqual([]);
  });

  it('fills only the features set so, the others waiting as suggestions', async () => {
    await using ps = await started({ description: 'suggest' });
    const id = await uploaded(ps);
    await ps.settle();

    expect(await valuesOf(ps, id)).toEqual({ title: invoiceAnswer.title, description: '' });
    expect(await waitingOf(ps, id)).toEqual({ description: invoiceAnswer.description });
  });

  it('checks at the moment of writing: a title typed while the AI answered wins', async () => {
    const answer = held();
    fake.answerWith({ answer: invoiceAnswer, heldUntil: answer.until });
    await using ps = await started();
    const id = await uploaded(ps);
    const settled = ps.settle();
    await fake.untilReceived(1);
    await ps.person.documents.update({ path: { id }, body: { title: 'Acme March' } });
    answer.release();
    await settled;

    expect(await valuesOf(ps, id)).toEqual({
      title: 'Acme March',
      description: invoiceAnswer.description,
    });
    expect(await waitingOf(ps, id)).toEqual({ title: invoiceAnswer.title });
  });

  it('writes nothing on a document moved to the trash while the AI answered', async () => {
    const answer = held();
    fake.answerWith({ answer: invoiceAnswer, heldUntil: answer.until });
    await using ps = await started();
    const id = await uploaded(ps);
    const settled = ps.settle();
    await fake.untilReceived(1);
    await ps.person.documents.moveToTrash({ path: { id } });
    answer.release();
    await settled;
    await ps.person.trash.restoreDocument({ path: { id } });

    expect(await valuesOf(ps, id)).toEqual({ title: 'invoice-1042', description: '' });
    expect((await sectionOf(ps, id)).filled).toEqual([]);
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', failedItems: [] }]);
  });

  it('writes nothing for a version no longer current, leaving it to the new one’s run', async () => {
    const answer = held();
    const corrected = { ...invoiceAnswer, title: 'Corrected invoice 1042' };
    fake.answerInTurn({ answer: invoiceAnswer, heldUntil: answer.until }, { answer: corrected });
    await using ps = await started({ description: 'suggest' });
    const id = await uploaded(ps);
    const settled = ps.settle();
    await fake.untilReceived(1);
    await newVersion(ps, id, 'invoice-1042-corrected.pdf');
    ps.setText(id, `${invoiceText} (corrected)`);
    answer.release();
    await settled;
    await ps.settle();

    expect((await valuesOf(ps, id)).title).toBe('Corrected invoice 1042');
    expect((await sectionOf(ps, id)).filled).toMatchObject([
      { kind: 'title', value: 'Corrected invoice 1042', was: 'invoice-1042', versionNumber: 2 },
    ]);
  });

  it('never replaces on a new version what it filled for an earlier one; the new values wait', async () => {
    const corrected = {
      title: 'Corrected invoice 1042',
      description: 'Acme Corporation’s corrected invoice 1042.',
      tags: [],
    };
    fake.answerInTurn({ answer: invoiceAnswer }, { answer: corrected });
    await using ps = await started();
    const id = await uploaded(ps);
    await ps.settle();

    await newVersion(ps, id, 'invoice-1042-corrected.pdf');
    ps.setText(id, `${invoiceText} (corrected)`);
    await ps.settle();

    expect(await valuesOf(ps, id)).toEqual({
      title: invoiceAnswer.title,
      description: invoiceAnswer.description,
    });
    expect(await waitingOf(ps, id)).toEqual({
      title: corrected.title,
      description: corrected.description,
    });
    expect((await sectionOf(ps, id)).filled).toHaveLength(2);
  });

  it('fills on "Suggest with AI" too', async () => {
    await using ps = await started({ autoSuggest: false });
    const id = await uploaded(ps);
    await ps.settle();
    await suggest(ps, id);
    await ps.settle();

    expect((await valuesOf(ps, id)).title).toBe(invoiceAnswer.title);
  });

  it('leaves each value waiting when it may not write documents (insufficient_scope)', async () => {
    await using ps = await createTestEnvironment({
      plugin: ai,
      manifest: { ...manifest, scopes: ['tags:write'] },
      settings: { ...fakeSettings(fake.address), ...filling },
    });
    const id = await uploaded(ps);
    await ps.settle();

    expect(await valuesOf(ps, id)).toEqual({ title: 'invoice-1042', description: '' });
    expect(await waitingOf(ps, id)).toEqual({
      title: invoiceAnswer.title,
      description: invoiceAnswer.description,
    });
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', failedItems: [] }]);
  });

  it('shows a value changed since, naming no one: the document’s last change may be another value’s', async () => {
    await using ps = await started();
    const id = await uploaded(ps);
    await ps.settle();
    const sara = await ps.addPerson({ name: 'Sara Khan', role: 'member' });
    await sara.documents.update({ path: { id }, body: { title: 'Acme March' } });

    const { filled } = await sectionOf(ps, id);
    expect(filled).toMatchObject([
      { kind: 'title', changedSince: true },
      { kind: 'description', changedSince: false },
    ]);
    expect(JSON.stringify(filled)).not.toContain('Sara Khan');
  });
});

describe('a write that fails', () => {
  /** A document as AI fetches it, its title still the file name's and its description empty. */
  const fetched = {
    title: 'invoice-1042',
    fileName: 'invoice-1042.pdf',
    description: '',
    versionId: 'v1',
  } as unknown as FetchedDocument;

  it('fills nothing for that value, and goes on with the next', async () => {
    const edits: string[] = [];
    const ctx = {
      api: {
        documents: {
          update: ({ body }: { body: Record<string, string> }) => {
            const [kind = ''] = Object.keys(body);
            edits.push(kind);
            if (kind === 'title') return Promise.reject(new Error('The document went away.'));
            return Promise.resolve({ updatedAt: '2026-11-04T10:00:00.000Z' });
          },
        },
      },
    } as unknown as HandlerContext;

    const filled = await fillAutomatically(ctx, {
      documentId: 'd1',
      versionId: 'v1',
      answer: invoiceAnswer,
      settings: settingsOf({ settings: filling }),
      decided: () => false,
      fetch: () => Promise.resolve(fetched),
    });

    expect(edits).toEqual(['title', 'description']);
    expect(filled).toEqual({
      late: false,
      fills: [
        {
          kind: 'description',
          value: invoiceAnswer.description,
          previous: '',
          filledAt: new Date('2026-11-04T10:00:00.000Z'),
        },
      ],
    });
  });
});

describe('the file-name title', () => {
  it.each([
    ['invoice-1042.pdf', 'invoice-1042'],
    ['Scan 2026 .PDF', 'Scan 2026'],
    ['archive.tar.gz', 'archive.tar'],
    ['README', 'README'],
    ['.bashrc', '.bashrc'],
  ])('of %s is %s', (fileName, title) => {
    expect(titleFrom(fileName)).toBe(title);
  });
});
