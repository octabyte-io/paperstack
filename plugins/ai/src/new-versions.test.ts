// Each new current version gets one AI run of its own (ADR 0124), on the SDK's test environment
// against the fake AI server: a new version and a restore start a run under the same start rule as
// a new upload, while "Suggest for new uploads" is on; its answer replaces the earlier versions'
// waiting suggestions only once it arrives, in one go, never offering again a value already
// accepted or rejected on the document; and a run that fails, is skipped or finds no words leaves
// them as they are.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  decide,
  fakeSettings,
  invoiceAnswer,
  newVersion,
  slow,
  startAi,
  suggest,
  suggestedUpload,
  suggestionsOf,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';

/** What the fake answers for the corrected invoice, version 2. */
const correctedAnswer = {
  title: 'Corrected invoice 1042 from Acme Corporation',
  description: 'Acme Corporation’s corrected invoice 1042 for 1,250.00 EUR.',
  tags: [],
};

/** The corrected invoice's words. */
const correctedText = 'INVOICE 1042 (corrected)\nAcme Corporation\nTotal due: 1,250.00 EUR';

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerInTurn({ answer: invoiceAnswer }, { answer: correctedAnswer });
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

/** AI set up for the fake, with `settings` on top. */
const started = (settings: Record<string, string | boolean> = {}) =>
  startAi({ settings: { ...fakeSettings(fake.address), ...settings } });

/** One suggestion as the `suggestions` call answers it, as far as these tests read it. */
interface Answered {
  readonly id: string;
  readonly kind: 'title' | 'description';
  readonly value: string;
  readonly state: string;
  readonly versionNumber: number;
}

/** The `suggestions` call's answer on document `id`, typed as far as these tests read it. */
const sectionOf = async (ps: TestEnvironment, id: string) =>
  (await suggestionsOf(ps, id)) as unknown as {
    versionNumber: number;
    noWordsYet: boolean;
    run: { state: string; reason: string | null; versionNumber: number } | null;
    suggestions: Answered[];
  };

/** Accepts `suggestion` on document `id` as the section does: writes it, then records it. */
async function accept(ps: TestEnvironment, id: string, suggestion: Answered | undefined) {
  if (suggestion === undefined) throw new Error('No suggestion to accept.');
  const { kind, value } = suggestion;
  await ps.person.documents.update({ path: { id }, body: { [kind]: value } });
  await decide(ps, id, { accept: [{ id: suggestion.id, value }] });
}

describe('a new version', slow, () => {
  it('gets one run, whose suggestions replace version 1’s waiting ones', async () => {
    await using ps = await started();
    const id = await suggestedUpload(ps);

    await newVersion(ps, id, 'invoice-1042-corrected.pdf');
    ps.setText(id, correctedText);
    await ps.settle();

    expect(fake.received).toHaveLength(2);
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished' }, { status: 'finished' }]);
    expect(await sectionOf(ps, id)).toMatchObject({
      versionNumber: 2,
      run: { state: 'done', versionNumber: 2 },
      suggestions: [
        { kind: 'title', value: correctedAnswer.title, state: 'suggested', versionNumber: 2 },
        {
          kind: 'description',
          value: correctedAnswer.description,
          state: 'suggested',
          versionNumber: 2,
        },
      ],
    });
    expect((await sectionOf(ps, id)).suggestions).toHaveLength(2);
  });

  it('leaves version 1’s waiting suggestions shown until its own arrive', async () => {
    let release = () => {};
    const heldUntil = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.answerInTurn({ answer: invoiceAnswer }, { answer: correctedAnswer, heldUntil });
    await using ps = await started();
    const id = await suggestedUpload(ps);
    await newVersion(ps, id, 'invoice-1042-corrected.pdf');
    ps.setText(id, correctedText);

    const settled = ps.settle();
    await fake.untilReceived(2);
    const meanwhile = await sectionOf(ps, id);
    release();
    await settled;

    expect(meanwhile).toMatchObject({
      versionNumber: 2,
      run: { state: 'running', versionNumber: 2 },
      suggestions: [
        { value: invoiceAnswer.title, state: 'suggested', versionNumber: 1 },
        { value: invoiceAnswer.description, state: 'suggested', versionNumber: 1 },
      ],
    });
    expect((await sectionOf(ps, id)).suggestions.map(({ value }) => value)).toEqual([
      correctedAnswer.title,
      correctedAnswer.description,
    ]);
  });

  it('never offers again a title rejected or a description accepted on version 1', async () => {
    fake.answerWith({ answer: invoiceAnswer });
    await using ps = await started();
    const id = await suggestedUpload(ps);
    const [title, description] = (await sectionOf(ps, id)).suggestions;
    await decide(ps, id, { reject: [title?.id ?? ''] });
    await accept(ps, id, description);

    await newVersion(ps, id, 'invoice-1042-corrected.pdf');
    ps.setText(id, correctedText);
    await ps.settle();

    expect(fake.received).toHaveLength(2);
    expect(await sectionOf(ps, id)).toMatchObject({
      run: { state: 'done', versionNumber: 2 },
      suggestions: [
        { kind: 'title', state: 'rejected', versionNumber: 1 },
        { kind: 'description', state: 'accepted', versionNumber: 1 },
      ],
    });
    expect((await sectionOf(ps, id)).suggestions).toHaveLength(2);
    const document = await ps.person.documents.get({ path: { id } });
    expect(document.description).toBe(invoiceAnswer.description);
  });

  it('keeps the section checking while its run may still start by itself', async () => {
    await using ps = await started();
    const id = await suggestedUpload(ps);
    expect(await suggestionsOf(ps, id)).toMatchObject({ justAdded: false });

    await newVersion(ps, id, 'invoice-1042-corrected.pdf');

    expect(await suggestionsOf(ps, id)).toMatchObject({ justAdded: true });
    ps.setText(id, correctedText);
    await ps.settle();
    expect(await suggestionsOf(ps, id)).toMatchObject({ justAdded: false });
  });

  it('starts one run however many signals of new words come', async () => {
    await using ps = await started();
    const id = await suggestedUpload(ps);
    await newVersion(ps, id, 'invoice-1042-corrected.pdf');

    ps.setText(id, correctedText);
    ps.setPluginText(id, 'ocr', 'INVOICE 1042 (corrected)');
    await ps.settle();
    ps.setPluginText(id, 'ocr', 'INVOICE 1042 (corrected), page 2');
    await ps.settle();

    expect(fake.received).toHaveLength(2);
    expect(ps.jobRuns()).toHaveLength(2);
  });

  it('sends nothing with Suggest for new uploads off', async () => {
    await using ps = await started();
    const id = await suggestedUpload(ps);
    await ps.plugin.saveSettings({ ...fakeSettings(fake.address), autoSuggest: false });

    await newVersion(ps, id, 'invoice-1042-corrected.pdf');
    ps.setText(id, correctedText);
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    expect(await sectionOf(ps, id)).toMatchObject({
      versionNumber: 2,
      run: { versionNumber: 1 },
      suggestions: [{ versionNumber: 1 }, { versionNumber: 1 }],
    });
  });
});

describe('a restored version', slow, () => {
  it('gets a run like a new version', async () => {
    await using ps = await started();
    const id = await suggestedUpload(ps);
    await newVersion(ps, id, 'invoice-1042-corrected.pdf');
    ps.setText(id, correctedText);
    await ps.settle();
    fake.answerWith({ answer: invoiceAnswer });

    await ps.person.versions.restore({ path: { id, number: '1' } });
    ps.setText(id, 'INVOICE 1042\nAcme Corporation\nTotal due: 1,200.00 EUR');
    await ps.settle();

    expect(fake.received).toHaveLength(3);
    expect(await sectionOf(ps, id)).toMatchObject({
      versionNumber: 3,
      run: { state: 'done', versionNumber: 3 },
      suggestions: [
        { value: invoiceAnswer.title, versionNumber: 3 },
        { value: invoiceAnswer.description, versionNumber: 3 },
      ],
    });
  });

  it('sends nothing with Suggest for new uploads off', async () => {
    await using ps = await started();
    const id = await suggestedUpload(ps);
    await ps.plugin.saveSettings({ ...fakeSettings(fake.address), autoSuggest: false });
    await newVersion(ps, id, 'invoice-1042-corrected.pdf');
    ps.setText(id, correctedText);
    await ps.settle();

    await ps.person.versions.restore({ path: { id, number: '1' } });
    ps.setText(id, 'INVOICE 1042');
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    expect(await sectionOf(ps, id)).toMatchObject({ versionNumber: 3, run: { versionNumber: 1 } });
  });
});

describe('a new version whose run makes no suggestions', slow, () => {
  /** Expects version 1's waiting suggestions still there, and still accepted when asked. */
  async function expectVersion1Kept(ps: TestEnvironment, id: string) {
    const { suggestions } = await sectionOf(ps, id);
    expect(suggestions).toMatchObject([
      { value: invoiceAnswer.title, state: 'suggested', versionNumber: 1 },
      { value: invoiceAnswer.description, state: 'suggested', versionNumber: 1 },
    ]);
    await accept(ps, id, suggestions[0]);
    const document = await ps.person.documents.get({ path: { id } });
    expect(document.title).toBe(invoiceAnswer.title);
  }

  it('keeps version 1’s waiting suggestions when it fails', async () => {
    fake.answerInTurn({ answer: invoiceAnswer }, 'keyRefused');
    await using ps = await started();
    const id = await suggestedUpload(ps);

    await newVersion(ps, id, 'invoice-1042-corrected.pdf');
    ps.setText(id, correctedText);
    await ps.settle();

    expect(await sectionOf(ps, id)).toMatchObject({
      run: { state: 'failed', reason: 'keyRefused', versionNumber: 2 },
    });
    await expectVersion1Kept(ps, id);
  });

  it('keeps version 1’s waiting suggestions below "no words yet" for a photo', async () => {
    await using ps = await started();
    const id = await suggestedUpload(ps);

    await newVersion(ps, id, 'invoice-scan.jpg');
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    expect(await sectionOf(ps, id)).toMatchObject({
      versionNumber: 2,
      noWordsYet: true,
      run: { versionNumber: 1 },
    });
    await expectVersion1Kept(ps, id);
  });
});

describe('“Suggest” on a new version with words but no run of its own', slow, () => {
  /** Expects Suggest to have sent version 2's words and its suggestions to replace version 1's. */
  async function expectVersion2Suggested(ps: TestEnvironment, id: string) {
    const before = fake.received.length;
    await suggest(ps, id);
    await ps.settle();
    expect(fake.received).toHaveLength(before + 1);
    expect(fake.received.at(-1)?.body).toContain('corrected');
    expect(await sectionOf(ps, id)).toMatchObject({
      run: { state: 'done', versionNumber: 2 },
      suggestions: [
        { value: correctedAnswer.title, versionNumber: 2 },
        { value: correctedAnswer.description, versionNumber: 2 },
      ],
    });
  }

  it('runs with Suggest for new uploads off, though version 1 left suggestions', async () => {
    await using ps = await started();
    const id = await suggestedUpload(ps);
    await ps.plugin.saveSettings({ ...fakeSettings(fake.address), autoSuggest: false });
    await newVersion(ps, id, 'invoice-1042-corrected.pdf');
    ps.setText(id, correctedText);
    await ps.settle();

    await expectVersion2Suggested(ps, id);
  });

  it('runs again after version 2’s run failed, though version 1 left suggestions', async () => {
    fake.answerInTurn({ answer: invoiceAnswer }, 'keyRefused', { answer: correctedAnswer });
    await using ps = await started();
    const id = await suggestedUpload(ps);
    await newVersion(ps, id, 'invoice-1042-corrected.pdf');
    ps.setText(id, correctedText);
    await ps.settle();
    expect(fake.received).toHaveLength(2);

    await expectVersion2Suggested(ps, id);
  });
});
