import { invoiceAnswer, invoicePdf } from '@paperstack/config/test-files';
import {
  type FakeAiServer,
  startFakeAiServer,
} from '@paperstack/plugin-ai/testing/fake-ai-server.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readEntriesWithEvents } from '../testing/audit.js';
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
import { expectTesseract } from '../testing/tesseract.js';
import { filePart } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// The built official AI suggesting field values on the real stack: the real api and worker,
// PostgreSQL and Valkey, with AI pointed at its fake OpenAI-compatible server. The organization
// has the five fields of the invoice demo (Invoice Number and Customer text, Invoice Date and Due
// Date date, Total number), a user field "Approver" and a select field "Status"; another document
// holds an Invoice Number of its own, and the invoice's Customer is typed by hand before AI reads
// it. The fake receives only the fields left to fill in, by name, form and option names (no user
// field, no filled field, no ids, colours or other documents' values), and answers each of them,
// the Total in a form a number field refuses. The section's read shows the fitting ones only. A
// Viewer's Accept is refused at both steps and changes nothing; a Member accepts three, written
// as the Member through AI (the audit log and `document.value_changed` say so), never by the
// plugin; the Due Date the Member rejects is never sent or suggested again after "Suggest again"
// (offered once "Run OCR" read newer words, so this file needs Tesseract).
//
// AI keeps data, so its plugin name is one per test file: this file runs a copy of the built AI
// as `ai-fields`, beside the built OCR.

await expectTesseract();

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 60_000, interval: 200 });

/** This file's copy of the built AI. */
const ai = 'ai-fields';

/** The Customer typed by hand on the invoice, and the other document's Invoice Number. */
const typed = { customer: 'Acme Corporation (typed)', otherNumber: 'INV-0999-OTHER' };

/** What the fake answers: the invoice's title and description, a value for every field it got. */
const fieldsAnswer = {
  ...invoiceAnswer,
  fields: [
    { field: 'Invoice Number', values: ['INV-2041'] },
    { field: 'Invoice Date', values: ['2026-09-20'] },
    { field: 'Due Date', values: ['2026-10-20'] },
    // With a thousands separator, which a number field refuses: never suggested.
    { field: 'Total', values: ['4,250.00'] },
    { field: 'Status', values: ['Unpaid'] },
  ],
};

/** One AI field value suggestion as AI's `suggestions` call answers it. */
interface FieldSuggestion {
  id: string;
  fieldId: string;
  name: string;
  value: string;
  state: string;
  now: string | null;
}

describe('the built AI suggesting field values on the real stack', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let fake: FakeAiServer;
  const steps = stepsOn(() => stack);
  let member: Awaited<ReturnType<typeof addPerson>>;
  let memberCookie: string;
  let viewerCookie: string;
  /** The organization's fields by name, and the Status options by name. */
  const field: Record<string, string> = {};
  const option: Record<string, string> = {};
  /** The Status options' colours. */
  const colors: string[] = [];
  /** The Northwind invoice. */
  let invoice: string;

  beforeAll(async () => {
    await folder.addOcr();
    await folder.addAi(ai);
    fake = await startFakeAiServer();
    stack = await startPluginStack({
      folder,
      timings: roomyPluginTimings(),
      jobTimings: shortJobTimings({ itemLimitMs: 30_000 }),
    });
    await steps.turnOn('ocr', ['documents:write']);
    // Auto OCR off: the text invoice never needs OCR's words, until "Run OCR" below.
    const ocrSaved = await callPlugin(stack.url, stack.cookie, 'PATCH', 'ocr/settings', {
      settings: { autoOcr: false },
    });
    expect(ocrSaved.status).toBe(200);
    await steps.turnOn(ai, ['documents:write', 'tags:write']);
    // "Suggest for new uploads" off, so the Customer is typed before AI reads the invoice.
    const saved = await callPlugin(stack.url, stack.cookie, 'PATCH', `${ai}/settings`, {
      settings: { provider: 'other', address: fake.address, model: 'llama3.2', autoSuggest: false },
    });
    expect(saved.status).toBe(200);
    const { organizationId } = stack.owner;
    member = await addPerson(stack.databaseUrl, organizationId, 'member', {
      name: 'Omar Ali',
      email: 'omar@example.com',
    });
    memberCookie = await signIn(stack.url, member);
    viewerCookie = await signIn(
      stack.url,
      await addPerson(stack.databaseUrl, organizationId, 'viewer', { email: 'vi@example.com' }),
    );
    const values = valueCalls(stack);
    for (const [name, type] of [
      ['Invoice Number', 'text'],
      ['Invoice Date', 'date'],
      ['Due Date', 'date'],
      ['Customer', 'text'],
      ['Total', 'number'],
      ['Approver', 'user'],
      ['Status', 'select'],
    ] as const) {
      field[name] = await values.addField(name, type);
    }
    for (const name of ['Paid', 'Unpaid']) {
      option[name] = await values.addOption(String(field['Status']), name);
    }
    const listed = await callApi(stack.url, stack.cookie, 'GET', '/api/v1/fields');
    const { items } = JSON.parse(listed.text) as { items: { options?: { color: string }[] }[] };
    colors.push(...items.flatMap(({ options = [] }) => options.map(({ color }) => color)));
  });

  afterAll(async () => {
    await stack.stop();
    await fake[Symbol.asyncDispose]();
  });

  const values = () => valueCalls(stack);

  /** Runs AI's call `call` on the invoice as `cookie`'s holder (the Owner when left out). */
  const runCall = (call: string, input?: unknown, cookie = stack.cookie, plugin = ai) =>
    pluginCallAnswer(stack.url, { cookie }, plugin, call, { documentId: invoice, input });

  /** What AI's `suggestions` call answers on the invoice: its run and field suggestions. */
  const suggestionsNow = async (cookie = stack.cookie) =>
    (await runCall('suggestions', undefined, cookie)).body.answer as {
      run: { state: string } | null;
      newerWords: boolean;
      fields: FieldSuggestion[];
    };

  /** The invoice's field suggestions by field name. */
  const fieldsByName = async (cookie = stack.cookie) =>
    Object.fromEntries((await suggestionsNow(cookie)).fields.map((each) => [each.name, each]));

  /** The invoice's values, by field name. */
  async function valuesNow(): Promise<Record<string, unknown>> {
    const viewed = (await values().view(invoice)).body as {
      values: { fieldId: string; value: unknown }[];
    };
    const names = new Map(Object.entries(field).map(([name, id]) => [id, name]));
    return Object.fromEntries(
      viewed.values.map(({ fieldId, value }) => [String(names.get(fieldId)), value]),
    );
  }

  /** Writes `value` to the invoice's field `name` as AI's section does, as `cookie`'s holder. */
  const writeValue = (cookie: string, name: string, value: string) =>
    callThroughPlugin(
      stack.url,
      cookie,
      ai,
      'PUT',
      `documents/${invoice}/fields/${String(field[name])}`,
      {
        value,
      },
    );

  /** The requests the fake got about the invoice. */
  const sentAboutInvoice = () =>
    fake.received.filter(({ body }) => body.includes('File name: northwind.pdf'));

  /** The field lines of request `body`'s instructions: each a field's name in quotes, its form. */
  function fieldLinesOf(body = '{}') {
    const { messages } = JSON.parse(body) as { messages: { content: string }[] };
    return (messages[0]?.content ?? '').split('\n').filter((line) => line.startsWith('"'));
  }

  it('sends only the fields left to fill in, by name, form and option names, and shows only the values that fit', async () => {
    fake.answerWith({ answer: fieldsAnswer });
    const other = await stack.upload([filePart('other.txt', 'Another invoice', 'text/plain')]);
    expect(other.status).toBe(201);
    const otherId = String(other.body.id);
    expect(
      (await values().set(otherId, String(field['Invoice Number']), typed.otherNumber)).status,
    ).toBe(200);
    const uploaded = await stack.upload([
      filePart('northwind.pdf', invoicePdf(), 'application/pdf'),
    ]);
    expect(uploaded.status).toBe(201);
    invoice = String(uploaded.body.id);
    expect((await values().set(invoice, String(field['Customer']), typed.customer)).status).toBe(
      200,
    );

    // "Suggest with AI", once PaperStack has read the invoice's words.
    await waitUntil(async () => {
      expect((await runCall('suggest')).status).toBe(200);
    });
    await waitUntil(async () => {
      expect((await suggestionsNow()).run?.state).toBe('done');
    });

    const [sent, ...more] = sentAboutInvoice();
    expect(more).toEqual([]);
    expect(fieldLinesOf(sent?.body)).toEqual([
      '"Invoice Number" (text: one line, at most 255 characters)',
      '"Invoice Date" (date: YYYY-MM-DD)',
      '"Due Date" (date: YYYY-MM-DD)',
      '"Total" (number: plain decimal with a dot, no thousands separators or currency signs, at most 4 decimals, such as 4250.00)',
      '"Status" (one of these option names, exactly as written: "Paid", "Unpaid")',
    ]);
    const leaks = [...Object.values(field), ...Object.values(option), 'Approver', 'documentCount'];
    for (const leak of [...leaks, typed.customer, typed.otherNumber, 'color']) {
      expect(sent?.body).not.toContain(leak);
    }
    // A color is a short word ("red" sits inside the schema's "required"), so it is looked for as a whole value.
    for (const color of colors) expect(sent?.body).not.toContain(JSON.stringify(color));
    expect(
      (await suggestionsNow()).fields.map(({ name, value, state, now }) => ({
        name,
        value,
        state,
        now,
      })),
    ).toEqual([
      { name: 'Invoice Number', value: 'INV-2041', state: 'suggested', now: null },
      { name: 'Invoice Date', value: '2026-09-20', state: 'suggested', now: null },
      { name: 'Due Date', value: '2026-10-20', state: 'suggested', now: null },
      { name: 'Status', value: option['Unpaid'], state: 'suggested', now: null },
    ]);
    expect(await valuesNow()).toEqual({ Customer: typed.customer });
  });

  it('refuses a Viewer’s Accept of a value at both steps, changing nothing', async () => {
    const shown = await fieldsByName(viewerCookie);

    const written = await writeValue(viewerCookie, 'Invoice Number', 'INV-2041');
    const recorded = await runCall(
      'decide',
      { accept: [{ id: shown['Invoice Number']?.id, value: 'INV-2041' }] },
      viewerCookie,
    );

    expect(written.status).toBe(403);
    expect(recorded).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
    expect(await valuesNow()).toEqual({ Customer: typed.customer });
    expect(Object.values(await fieldsByName()).map(({ state }) => state)).toEqual([
      'suggested',
      'suggested',
      'suggested',
      'suggested',
    ]);
  });

  it('lets a Member accept values, each written only then, as the Member through AI, never by the plugin', async () => {
    const shown = await fieldsByName(memberCookie);
    const taken = [
      ['Invoice Number', 'INV-2041'],
      ['Invoice Date', '2026-09-20'],
      ['Status', String(option['Unpaid'])],
    ] as const;

    // As the section does: each value written through AI's section as the Member, then recorded.
    for (const [name, value] of taken) {
      expect((await writeValue(memberCookie, name, value)).status).toBe(200);
    }
    const recorded = await runCall(
      'decide',
      { accept: taken.map(([name, value]) => ({ id: shown[name]?.id, value })) },
      memberCookie,
    );

    expect(recorded.status).toBe(200);
    expect(await valuesNow()).toEqual({
      'Invoice Number': 'INV-2041',
      'Invoice Date': '2026-09-20',
      Customer: typed.customer,
      Status: option['Unpaid'],
    });
    expect(
      Object.values(await fieldsByName()).map(({ name, state }) => `${name} (${state})`),
    ).toEqual([
      'Invoice Number (accepted)',
      'Invoice Date (accepted)',
      'Due Date (suggested)',
      'Status (accepted)',
    ]);
    const entries = (await readEntriesWithEvents(stack.url, stack.cookie)).filter(
      ({ activity, subject }) => activity === 'document.field_set' && subject.id === invoice,
    );
    expect(
      entries.map(({ doer, throughPlugin, event }) => ({
        doer: { kind: doer.kind, userId: doer.userId },
        throughPlugin,
        event: event?.name,
      })),
    ).toEqual([
      ...taken.map(() => ({
        doer: { kind: 'person', userId: member.userId },
        throughPlugin: ai,
        event: 'document.value_changed',
      })),
      // The Customer typed by hand by the Owner, not through AI.
      {
        doer: { kind: 'person', userId: stack.owner.userId },
        throughPlugin: null,
        event: 'document.value_changed',
      },
    ]);
  });

  it('never sends or suggests the rejected Due Date again after “Suggest again”', async () => {
    const shown = await fieldsByName(memberCookie);
    expect(
      (await runCall('decide', { reject: [shown['Due Date']?.id] }, memberCookie)).status,
    ).toBe(200);
    // "Suggest again" is offered once newer words are read: here OCR's, from "Run OCR".
    expect((await runCall('run-ocr', undefined, memberCookie, 'ocr')).status).toBe(200);
    await waitUntil(async () => {
      expect((await suggestionsNow()).newerWords).toBe(true);
    });

    expect((await runCall('suggest', undefined, memberCookie)).status).toBe(200);

    await waitUntil(async () => {
      expect(sentAboutInvoice()).toHaveLength(2);
      expect((await suggestionsNow()).run?.state).toBe('done');
    });
    // Only the Total is left to fill in: the others are decided, or hold a value.
    expect(fieldLinesOf(sentAboutInvoice()[1]?.body)).toEqual([
      '"Total" (number: plain decimal with a dot, no thousands separators or currency signs, at most 4 decimals, such as 4250.00)',
    ]);
    expect(
      Object.values(await fieldsByName()).map(({ name, state }) => `${name} (${state})`),
    ).toEqual([
      'Invoice Number (accepted)',
      'Invoice Date (accepted)',
      'Due Date (rejected)',
      'Status (accepted)',
    ]);
    expect(await valuesNow()).not.toHaveProperty('Due Date');
  });
});
