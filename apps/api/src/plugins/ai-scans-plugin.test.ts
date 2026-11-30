import {
  invoiceAnswer as answer,
  invoicePdf,
  invoicePhotoJpg,
  invoiceScanPdf,
} from '@paperstack/config/test-files';
import {
  type FakeAiServer,
  startFakeAiServer,
} from '@paperstack/plugin-ai/testing/fake-ai-server.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  callPlugin,
  pluginCallAnswer,
  type PluginStack,
  roomyPluginTimings,
  shortJobTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { expectTesseract } from '../testing/tesseract.js';
import { filePart } from '../testing/upload-harness.js';

// The built official AI working on the words the built official OCR reads, on the real stack: the
// real api and worker, PostgreSQL, Valkey and the real `tesseract`, with AI pointed at its fake
// OpenAI-compatible server. A phone photo of the INV-2041 invoice and the same invoice scanned to
// a PDF have no words of their own, so AI starts once OCR has read them, and the fake receives
// "INV-2041", a word only in the picture. The text PDF of it starts on its file text, OCR left out.
// With Auto OCR off, a photo waits, the fake receiving nothing, until "Run OCR" is pressed. A
// version 2 gets suggestions of its own, without the title rejected on version 1.
//
// AI keeps data, so its plugin name is one per test file: the built-in AI belongs to
// ai-plugin.test.ts, and this file runs a copy of the built AI as `ai-scans`, beside the built OCR.

await expectTesseract();

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 60_000, interval: 200 });

/** This file's copy of the built AI. */
const ai = 'ai-scans';

/** The invoice's words as the scanned picture holds them, and no file name here does. */
const pictureWords = ['Northwind Supplies', 'INV-2041'];

/** One AI suggestion as AI's `suggestions` call answers it. */
interface Suggestion {
  id: string;
  kind: 'title' | 'description';
  value: string;
  state: string;
  versionNumber: number;
}

describe('the built AI on the words the built OCR reads', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let fake: FakeAiServer;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await folder.addOcr();
    await folder.addAi(ai);
    fake = await startFakeAiServer();
    fake.answerWith({ answer });
    stack = await startPluginStack({
      folder,
      timings: roomyPluginTimings(),
      jobTimings: shortJobTimings({ itemLimitMs: 30_000 }),
    });
    await steps.turnOn('ocr', ['documents:write']);
    await steps.turnOn(ai, ['documents:write', 'tags:write']);
    const saved = await callPlugin(stack.url, stack.cookie, 'PATCH', `${ai}/settings`, {
      settings: { provider: 'other', address: fake.address, model: 'llama3.2' },
    });
    expect(saved.status).toBe(200);
  });

  afterAll(async () => {
    await stack.stop();
    await fake[Symbol.asyncDispose]();
  });

  /** Saves OCR's Auto OCR setting. */
  async function autoOcr(on: boolean) {
    const saved = await callPlugin(stack.url, stack.cookie, 'PATCH', 'ocr/settings', {
      settings: { autoOcr: on },
    });
    expect(saved.status).toBe(200);
  }

  /** Runs plugin `plugin`'s call `call` on document `documentId` as the Owner, with `input`. */
  const runCall = (plugin: string, call: string, documentId: string, input?: unknown) =>
    pluginCallAnswer(stack.url, { cookie: stack.cookie }, plugin, call, { documentId, input });

  /** What AI's `suggestions` call answers on document `id`, the "AI suggestions" section's state. */
  const suggestionsOn = async (id: string) =>
    (await runCall(ai, 'suggestions', id)).body.answer as {
      noWordsYet: boolean;
      run: { state: string; versionNumber: number } | null;
      suggestions: Suggestion[];
    };

  /** Waits until document `id`'s current version `versionNumber` has the fake's suggestions. */
  const suggestedOn = (id: string, versionNumber = 1) =>
    waitUntil(async () => {
      expect(await suggestionsOn(id)).toMatchObject({
        run: { state: 'done', versionNumber },
        suggestions: [
          { kind: 'title', value: answer.title, state: 'suggested', versionNumber },
          { kind: 'description', value: answer.description, state: 'suggested', versionNumber },
        ],
      });
    });

  /** Uploads `bytes` as file `name` of type `type`; answers its document id. */
  async function upload(name: string, bytes: Buffer, type: string): Promise<string> {
    const uploaded = await stack.upload([filePart(name, bytes, type)]);
    expect(uploaded.status).toBe(201);
    return String(uploaded.body.id);
  }

  /** The bodies of the requests the fake got that are about the file `name`. */
  const sentAbout = (name: string) =>
    fake.received.map(({ body }) => body).filter((body) => body.includes(`File name: ${name}`));

  it('suggests a title and a description for the invoice photo from the words OCR read in it', async () => {
    const id = await upload('phone-upload.jpg', await invoicePhotoJpg(), 'image/jpeg');

    await suggestedOn(id);
    const [sent, ...more] = sentAbout('phone-upload.jpg');
    expect(more).toEqual([]);
    for (const words of pictureWords) expect(sent).toContain(words);
  });

  it('suggests for the scanned invoice PDF, with no file text, from the words OCR read in its page', async () => {
    const id = await upload('copier-0042.pdf', await invoiceScanPdf(), 'application/pdf');

    await suggestedOn(id);
    const [sent, ...more] = sentAbout('copier-0042.pdf');
    expect(more).toEqual([]);
    for (const words of pictureWords) expect(sent).toContain(words);
  });

  /** The text invoice, suggested from its file text: its version 2 comes later. */
  let textInvoice: string;

  it('suggests for the text invoice PDF from its file text, with no OCR', async () => {
    await autoOcr(false);

    textInvoice = await upload('scan-0193.pdf', invoicePdf(), 'application/pdf');

    await suggestedOn(textInvoice);
    const [sent, ...more] = sentAbout('scan-0193.pdf');
    expect(more).toEqual([]);
    for (const words of ['Invoice INV-2041', 'Total: 4,250.00']) expect(sent).toContain(words);
    expect(await runCall('ocr', 'status', textInvoice)).toMatchObject({
      body: { answer: { status: 'skipped', reason: 'auto_ocr_off' } },
    });
  });

  it('sends nothing for a photo with Auto OCR off until Run OCR is pressed, then suggests', async () => {
    const id = await upload('phone-later.jpg', await invoicePhotoJpg(), 'image/jpeg');

    await waitUntil(async () => {
      expect(await runCall('ocr', 'status', id)).toMatchObject({
        body: { answer: { status: 'skipped', reason: 'auto_ocr_off' } },
      });
    });
    expect(await suggestionsOn(id)).toMatchObject({ noWordsYet: true, run: null, suggestions: [] });
    expect(sentAbout('phone-later.jpg')).toEqual([]);

    expect(await runCall('ocr', 'run-ocr', id)).toMatchObject({
      status: 200,
      body: { answer: { asked: true } },
    });

    await suggestedOn(id);
    const [sent, ...more] = sentAbout('phone-later.jpg');
    expect(more).toEqual([]);
    for (const words of pictureWords) expect(sent).toContain(words);
  });

  it('suggests afresh for version 2, never offering again the title rejected on version 1', async () => {
    const { suggestions } = await suggestionsOn(textInvoice);
    const title = suggestions.find(({ kind }) => kind === 'title');
    expect(await runCall(ai, 'decide', textInvoice, { reject: [String(title?.id)] })).toMatchObject(
      { status: 200 },
    );
    // The model answers version 2 with the same title, and a new description.
    const corrected = 'Corrected Northwind Supplies invoice INV-2041, total 4,250.00.';
    fake.answerWith({ answer: { ...answer, description: corrected } });
    await autoOcr(true);

    const added = await stack.addVersion(textInvoice, [
      filePart('copier-0043.pdf', await invoiceScanPdf(), 'application/pdf'),
    ]);
    expect(added.status).toBe(201);

    await waitUntil(async () => {
      expect(await suggestionsOn(textInvoice)).toMatchObject({
        run: { state: 'done', versionNumber: 2 },
      });
    });
    expect((await suggestionsOn(textInvoice)).suggestions).toEqual([
      expect.objectContaining({ kind: 'title', value: answer.title, state: 'rejected' }),
      expect.objectContaining({ kind: 'description', value: corrected, versionNumber: 2 }),
    ]);
    // Sent under the document's file name, version 2 holding only OCR's words of its scanned page.
    const [, sent, ...more] = sentAbout('scan-0193.pdf');
    expect(more).toEqual([]);
    for (const words of pictureWords) expect(sent).toContain(words);
  });
});
