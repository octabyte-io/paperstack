import {
  invoiceAnswer,
  invoiceFullAnswer as answer,
  invoiceScanPdf,
} from '@paperstack/config/test-files';
import {
  type FakeAiServer,
  startFakeAiServer,
} from '@paperstack/plugin-ai/testing/fake-ai-server.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { valueCalls } from '../testing/fields.js';
import { callApi } from '../testing/folder-access.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  callPlugin,
  callThroughPlugin,
  pluginCallAnswer,
  type PluginStack,
  roomyPluginTimings,
  shortJobTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { searchCalls } from '../testing/search.js';
import { expectTesseract } from '../testing/tesseract.js';
import { filePart, multipart } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// The invoice example (an uploaded invoice fills itself in) end to end on the real
// stack: the real api and worker, PostgreSQL, Valkey and the real `tesseract`, with the built
// official OCR and AI, AI pointed at its fake OpenAI-compatible server answering the invoice's
// title, description, tags "invoice", "acme" and "Q3-2026" and its five field values. The Owner
// saves AI's settings through the settings api: Title, Tags and Fields filled in automatically,
// Description suggested. Ali, a Member, uploads the scanned invoice.pdf (no words of its own): OCR
// reads it, the fake receives words only the picture holds, and AI fills in the title (still the
// file name's), the two tags the organization has and all five fields, as the plugin; the new tag
// "Q3-2026" and the description wait, and searching by tag and by Customer finds the invoice. Ali
// undoes the Total, written as Ali through AI, and it is never sent again. Description switched to
// Fill in automatically, with no restart, a second invoice gets its description filled. Sara, an
// Admin, runs "Suggest with AI" on three older text documents: each gets its results, asked by her.
//
// AI keeps data, so its plugin name is one per test file: this file runs a copy of the built AI
// as `ai-invoice`, beside the built OCR.

await expectTesseract();

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 60_000, interval: 200 });

/** This file's copy of the built AI. */
const ai = 'ai-invoice';

/** The invoice's five fields and their types, as the organization makes them. */
const invoiceFields = [
  ['Customer', 'text'],
  ['Invoice Number', 'text'],
  ['Invoice Date', 'date'],
  ['Due Date', 'date'],
  ['Total', 'number'],
] as const;

/** One value AI filled in itself, as AI's `suggestions` call answers it. */
interface Filled {
  id: string;
  kind: 'title' | 'description' | 'tag' | 'field';
  value: string;
  state: string;
  was: string | null;
  name?: string;
  fieldId?: string;
  decidedBy: { you: boolean; name: string | null } | null;
}

/** What AI's `suggestions` call answers, the "AI suggestions" section's state. */
interface Suggestions {
  run: {
    state: string;
    startedHow: string;
    askedBy: { you: boolean; name: string | null } | null;
  } | null;
  suggestions: { kind: string; value: string; state: string }[];
  filled: Filled[];
  tags: { name: string; tagId: string | null; new: boolean; state: string }[];
  fields: { name: string; value: string; state: string }[];
}

/** A document as the api answers it. */
interface ApiDocument {
  title: string;
  description: string;
  tags: { name: string }[];
  values: { fieldId: string; value: unknown }[];
}

describe('the invoice example end to end on the real stack', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let fake: FakeAiServer;
  const steps = stepsOn(() => stack);
  let ali: Awaited<ReturnType<typeof addPerson>>;
  let aliCookie: string;
  let sara: Awaited<ReturnType<typeof addPerson>>;
  let saraCookie: string;
  /** The organization's fields, by name. */
  const field: Record<string, string> = {};
  /** The first invoice Ali uploads. */
  let invoice: string;
  /** The three older text documents. */
  let older: string[];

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
    // Three text documents from before AI was turned on, their words read: AI never ran on them.
    const calls = searchCalls(stack);
    older = await calls.addAll([
      { title: 'invoice-1042' },
      { title: 'invoice-1043' },
      { title: 'invoice-1044' },
    ]);
    for (const [n, id] of older.entries()) {
      await calls.putText(id, `INVOICE ${String(1042 + n)}\nAcme Corporation`);
    }
    await steps.turnOn('ocr', ['documents:write']);
    await steps.turnOn(ai, ['documents:write', 'tags:write']);
    const { organizationId } = stack.owner;
    ali = await addPerson(stack.databaseUrl, organizationId, 'member', {
      name: 'Ali Khan',
      email: 'ali@example.com',
    });
    aliCookie = await signIn(stack.url, ali);
    sara = await addPerson(stack.databaseUrl, organizationId, 'admin', {
      name: 'Sara Stone',
      email: 'sara@example.com',
    });
    saraCookie = await signIn(stack.url, sara);
  });

  afterAll(async () => {
    await stack.stop();
    await fake[Symbol.asyncDispose]();
  });

  /** Saves AI's `settings` through the settings api, as the Owner. */
  async function saveSettings(settings: Record<string, unknown>) {
    const saved = await callPlugin(stack.url, stack.cookie, 'PATCH', `${ai}/settings`, {
      settings,
    });
    expect(saved.status).toBe(200);
  }

  /** Runs AI's call `call` on document `documentId` as `cookie`'s holder, with `input`. */
  const runCall = (call: string, documentId: string, cookie: string, input?: unknown) =>
    pluginCallAnswer(stack.url, { cookie }, ai, call, { documentId, input });

  /** What AI's `suggestions` call answers on document `id`, as `cookie`'s holder (the Owner). */
  const suggestionsOn = async (id: string, cookie = stack.cookie) =>
    (await runCall('suggestions', id, cookie)).body.answer as Suggestions;

  /** Document `id` as the Owner reads it. */
  const documentNow = async (id: string) =>
    (await valueCalls(stack).view(id)).body as unknown as ApiDocument;

  /** Document `id`'s values, by field name. */
  async function valuesOn(id: string): Promise<Record<string, unknown>> {
    const names = new Map(Object.entries(field).map(([name, fieldId]) => [fieldId, name]));
    return Object.fromEntries(
      (await documentNow(id)).values.map(({ fieldId, value }) => [
        String(names.get(fieldId)),
        value,
      ]),
    );
  }

  /** Uploads the scanned invoice as `name`, as Ali; answers its document id. */
  async function aliUploads(name: string): Promise<string> {
    const { body, contentType } = multipart([
      filePart(name, await invoiceScanPdf(), 'application/pdf'),
    ]);
    const uploaded = await stack.post(body, { 'content-type': contentType, cookie: aliCookie });
    expect(uploaded.status).toBe(201);
    return String(uploaded.body.id);
  }

  /** The requests the fake got about the file `name`. */
  const sentAbout = (name: string) =>
    fake.received.filter(({ body }) => body.includes(`File name: ${name}`));

  /** The field lines of request `body`'s instructions: each a field's name in quotes, its form. */
  function fieldLinesOf(body = '{}') {
    const { messages } = JSON.parse(body) as { messages: { content: string }[] };
    return (messages[0]?.content ?? '').split('\n').filter((line) => line.startsWith('"'));
  }

  /** The audit entries about document `id`, newest first. */
  const entriesOn = (id: string) => readAuditLog(stack.url, stack.cookie, `subject=${id}`);

  /** The ids searching `words` finds. */
  const found = (words: string) => searchCalls(stack).find(words);

  it('fills in the scanned invoice’s title, tags and fields as AI, leaving the new tag and the description to wait', async () => {
    await saveSettings({
      provider: 'other',
      address: fake.address,
      model: 'llama3.2',
      title: 'fill',
      description: 'suggest',
      tags: 'fill',
      fields: 'fill',
    });
    for (const name of ['invoice', 'acme']) {
      const made = await callApi(stack.url, stack.cookie, 'POST', '/api/v1/tags', { name });
      expect(made.status).toBe(201);
    }
    for (const [name, type] of invoiceFields) {
      field[name] = await valueCalls(stack).addField(name, type);
    }

    invoice = await aliUploads('invoice.pdf');

    await waitUntil(async () => {
      expect((await suggestionsOn(invoice)).run?.state).toBe('done');
    });
    const [sent, ...more] = sentAbout('invoice.pdf');
    expect(more).toEqual([]);
    // Words only the scanned picture holds: OCR read them.
    for (const words of ['Acme Corporation', 'INV-2041']) expect(sent?.body).toContain(words);
    const now = await documentNow(invoice);
    expect(now).toMatchObject({ title: answer.title, description: '' });
    expect(now.tags.map(({ name }) => name).sort()).toEqual(['acme', 'invoice']);
    expect(await valuesOn(invoice)).toEqual({
      Customer: 'Acme Corporation',
      'Invoice Number': 'INV-2041',
      'Invoice Date': '2026-09-20',
      'Due Date': '2026-10-20',
      Total: '4250.00',
    });
    const shown = await suggestionsOn(invoice, aliCookie);
    expect(shown.suggestions).toEqual([
      expect.objectContaining({
        kind: 'description',
        value: answer.description,
        state: 'suggested',
      }),
    ]);
    expect(shown.tags).toEqual([
      expect.objectContaining({ name: 'Q3-2026', tagId: null, new: true, state: 'suggested' }),
    ]);
    expect(shown.filled.map(({ kind, value, state }) => `${kind} ${value} (${state})`)).toEqual([
      `title ${answer.title} (filled)`,
      'tag invoice (filled)',
      'tag acme (filled)',
      'field Acme Corporation (filled)',
      'field INV-2041 (filled)',
      'field 2026-09-20 (filled)',
      'field 2026-10-20 (filled)',
      'field 4250.00 (filled)',
    ]);
    expect(shown.filled[0]?.was).toBe('invoice');
    const tags = await callApi(stack.url, stack.cookie, 'GET', '/api/v1/tags?limit=100');
    const { items } = JSON.parse(tags.text) as { items: { name: string }[] };
    expect(items.map(({ name }) => name).sort()).toEqual(['acme', 'invoice']);
    // Each fill written by AI itself, through its own token.
    const byAi = (await entriesOn(invoice))
      .filter(({ doer }) => doer.kind === 'plugin' && doer.pluginName === ai)
      .map(({ activity }) => activity);
    expect(byAi.filter((activity) => activity !== 'version.text_saved').sort()).toEqual([
      'document.edited',
      ...Array.from({ length: 5 }, () => 'document.field_set'),
      'document.tag_added',
      'document.tag_added',
    ]);
    expect(await found('tag:invoice')).toEqual([invoice]);
    expect(await found('customer:="Acme Corporation"')).toEqual([invoice]);
  });

  it('lets Ali undo the Total, cleared as Ali through AI, and never sends it again', async () => {
    const total = (await suggestionsOn(invoice, aliCookie)).filled.find(
      ({ kind, fieldId }) => kind === 'field' && fieldId === field['Total'],
    );

    // As the section does: the value cleared through AI's section as Ali, then recorded undone.
    const cleared = await callThroughPlugin(
      stack.url,
      aliCookie,
      ai,
      'DELETE',
      `documents/${invoice}/fields/${String(field['Total'])}`,
    );
    expect(cleared.status).toBeLessThan(300);
    expect((await runCall('undo', invoice, aliCookie, { id: total?.id })).status).toBe(200);

    expect(await valuesOn(invoice)).not.toHaveProperty('Total');
    expect((await suggestionsOn(invoice)).filled).toContainEqual(
      expect.objectContaining({
        id: total?.id,
        state: 'undone',
        decidedBy: { you: false, name: 'Ali Khan' },
      }),
    );
    const [clearing] = (await entriesOn(invoice)).filter(
      ({ activity }) => activity === 'document.field_cleared',
    );
    expect(clearing).toMatchObject({
      doer: { kind: 'person', userId: ali.userId },
      throughPlugin: ai,
    });

    // Undone counts as rejected: "Suggest again" doesn't ask for the Total, nor fill it.
    expect((await runCall('suggest', invoice, aliCookie)).status).toBe(200);
    await waitUntil(async () => {
      expect(sentAbout('invoice.pdf')).toHaveLength(2);
      expect((await suggestionsOn(invoice)).run?.state).toBe('done');
    });
    expect(fieldLinesOf(sentAbout('invoice.pdf')[1]?.body)).toEqual([]);
    expect(await valuesOn(invoice)).not.toHaveProperty('Total');
  });

  it('fills in a second invoice’s description once Description is set to Fill in automatically, with no restart', async () => {
    await saveSettings({ description: 'fill' });

    const second = await aliUploads('invoice-0002.pdf');

    await waitUntil(async () => {
      expect((await suggestionsOn(second)).run?.state).toBe('done');
    });
    expect(await documentNow(second)).toMatchObject({
      title: answer.title,
      description: answer.description,
    });
    expect((await suggestionsOn(second)).filled).toContainEqual(
      expect.objectContaining({ kind: 'description', value: answer.description, state: 'filled' }),
    );
  });

  it('runs Sara’s “Suggest with AI” on three older text documents, each asked by her', async () => {
    fake.answerWith({ answer: invoiceAnswer });

    const started = await callApi(
      stack.url,
      saraCookie,
      'POST',
      `/api/v1/plugin-list-actions/${ai}/suggest-with-ai`,
      { documentIds: older },
    );
    expect(started.status).toBe(200);
    const { id: run } = JSON.parse(started.text) as { id: string };

    await waitUntil(async () => {
      const read = await callApi(
        stack.url,
        saraCookie,
        'GET',
        `/api/v1/plugin-list-actions/${ai}/runs/${run}`,
      );
      expect(JSON.parse(read.text)).toMatchObject({
        state: 'finished',
        itemCount: 3,
        doneCount: 3,
        failedCount: 0,
      });
    });
    for (const id of older) {
      expect(await suggestionsOn(id)).toMatchObject({
        run: { state: 'done', startedHow: 'asked', askedBy: { you: false, name: 'Sara Stone' } },
      });
      expect(await documentNow(id)).toMatchObject({
        title: invoiceAnswer.title,
        description: invoiceAnswer.description,
      });
    }
    for (const n of [1042, 1043, 1044])
      expect(sentAbout(`invoice-${String(n)}.pdf`)).toHaveLength(1);
    // AI's runs page names Sara as the run's starter.
    const { body: runs } = await callPlugin(stack.url, stack.cookie, 'GET', `${ai}/runs`);
    const { pastRuns } = runs as { pastRuns: { id: string; startedBy: { id: string } | null }[] };
    expect(pastRuns.find(({ id }) => id === run)?.startedBy).toMatchObject({ id: sara.userId });
    const logged = (
      await readAuditLog(stack.url, stack.cookie, 'activity=plugin.list_action_run')
    ).filter(({ details }) => details['run'] === run);
    expect(logged).toEqual([
      expect.objectContaining({
        doer: expect.objectContaining({ kind: 'person', userId: sara.userId }) as unknown,
        details: expect.objectContaining({ action: 'suggest-with-ai', documents: 3 }) as unknown,
      }),
    ]);
  });
});
