import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  invoiceAnswer as answer,
  invoicePdf,
  invoiceTagsAnswer as taggedAnswer,
} from '@paperstack/config/test-files';
import {
  type FakeAiServer,
  startFakeAiServer,
} from '@paperstack/plugin-ai/testing/fake-ai-server.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { tagColors } from '../database/schema/index.js';
import { readAuditLog, readEntriesWithEvents } from '../testing/audit.js';
import { callApi } from '../testing/folder-access.js';
import { claimPluginName } from '../testing/plugin-names.js';
import {
  callPlugin,
  callThroughPlugin,
  pluginCallAnswer,
  postPlugin,
  roomyPluginTimings,
  shortJobTimings,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { expectTesseract } from '../testing/tesseract.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';
import { paperstackVersion } from '../version.js';
import { repoPluginsPath } from './official-plugins.js';
import { shipBuiltInPlugins } from './ship-built-in-plugins.js';

// The official AI plugin as PaperStack ships it: built into the api image in the built-in plugins
// place (ADR 0118), here the place the image build fills, made from the repo's built plugins, run
// by the real api and worker on PostgreSQL and Valkey. An Owner sees it listed as available with
// PaperStack's own version, installs it and turns it on, approving documents:write; it is held off
// as Needs OCR until the built-in OCR is on too (here with Auto OCR off); with no API key saved it
// still runs (never held off as "Needs settings"), its Connection box says what is
// missing, and "Suggest" is refused plainly. Then the Owner points it at a fake OpenAI-compatible
// server (AI's own test double) with a key: Test connection says the model answered, and a new
// text invoice gets a title and a description suggestion, the fake having received its file name
// and text with the key only as `Authorization: Bearer`. A Member accepts the title with a small
// edit, logged as theirs through AI; a Viewer's "Suggest" is refused. With the tags "invoice" and
// "acme" made, an Acme invoice gets the tags "invoice", "Acme" and the new "Q3-2026", the fake
// having received both tag names: a Viewer's Accept of them is refused, changing nothing; a Member
// accepts "invoice" and "Q3-2026", which is created only then, as the Member through AI, never by
// the plugin itself; "Acme" is rejected and doesn't come back after "Suggest again" (offered once
// "Run OCR" read newer words, so this step needs Tesseract). A 500 is tried again; a
// refused key fails the run at once, and the provider's error text, which repeats part of the key,
// is kept nowhere. A document trashed between tries is never sent again.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 30_000, interval: 100 });

/** The key the Owner saves, to look for where it went. */
const key = 'sk-test-4f1c9e2b7a';

/** One AI suggestion as AI's `suggestions` call answers it. */
interface Suggestion {
  id: string;
  kind: 'title' | 'description';
  value: string;
  state: string;
}

/** One AI tag suggestion as AI's `suggestions` call answers it. */
type TagSuggestion = Pick<Suggestion, 'id' | 'state'> &
  Record<'name', string> &
  Record<'tagId' | 'color', string | null> & { new: boolean };

describe('the built-in AI plugin', () => {
  const mounted = TestPluginsFolder.make();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let worker: RunningWorker;
  let fake: FakeAiServer;
  let member: Awaited<ReturnType<typeof addPerson>>;
  let memberCookie: string;
  let viewerCookie: string;
  /** The Northwind invoice, once uploaded with AI set up. */
  let invoice: string;

  beforeAll(async () => {
    await claimPluginName('ai');
    fake = await startFakeAiServer();
    const builtIn = await mkdtemp(join(tmpdir(), 'paperstack-built-in-ai-'));
    await shipBuiltInPlugins(repoPluginsPath, paperstackVersion, builtIn);
    const env = { PLUGINS_PATH: mounted.path, BUILT_IN_PLUGINS_PATH: builtIn };
    // A failed try waits 3 seconds before the next: long enough to trash a document in between.
    const jobTimings = shortJobTimings({ firstRetryMs: 3_000 });
    const pluginTimings = roomyPluginTimings();
    harness = await startUploadHarness({ env, jobTimings, pluginTimings });
    worker = await startTestWorker({
      databaseUrl: harness.databaseUrl,
      storageFolder: harness.storageFolder,
      queuePrefix: harness.queuePrefix,
      jobTimings,
      pluginTimings,
      env: { ...env, API_INTERNAL_URL: harness.url },
    });
    const { organizationId } = harness.owner;
    member = await addPerson(harness.databaseUrl, organizationId, 'member', {
      name: 'Omar Ali',
      email: 'omar@example.com',
    });
    memberCookie = await signIn(harness.url, member);
    viewerCookie = await signIn(
      harness.url,
      await addPerson(harness.databaseUrl, organizationId, 'viewer', { email: 'vi@example.com' }),
    );
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
    await fake[Symbol.asyncDispose]();
  });

  const ai = async () => (await callPlugin(harness.url, harness.cookie, 'GET', 'ai')).body;
  const post = (path: string, body?: unknown) =>
    postPlugin(harness.url, harness.cookie, path, body);

  /**
   * Runs `plugin`'s call `call` (AI's when left out) with `body` as `cookie`'s holder (the Owner
   * when left out).
   */
  const runCall = (call: string, body: unknown, cookie = harness.cookie, plugin = 'ai') =>
    pluginCallAnswer(harness.url, { cookie }, plugin, call, body);

  /** What AI's `suggestions` call answers on document `id`, the "AI suggestions" section's state. */
  const suggestionsOn = async (id: string, cookie = harness.cookie) =>
    (await runCall('suggestions', { documentId: id }, cookie)).body.answer as {
      run: { state: string; reason: string | null } | null;
      suggestions: Suggestion[];
      tags: TagSuggestion[];
      newerWords: boolean;
      now: { title: string; description: string };
    };

  /** Calls the api at `path` as AI's section does, as `cookie`'s holder: through AI. */
  const asSection = (cookie: string, method: string, path: string, body?: unknown) =>
    callThroughPlugin(harness.url, cookie, 'ai', method, path, body);

  /** What the Owner reads at `path` on the api. */
  const read = async <T>(path: string) =>
    JSON.parse((await callApi(harness.url, harness.cookie, 'GET', `/api/v1/${path}`)).text) as T;

  /** The organization's tags. */
  const tagsNow = async () =>
    (await read<{ items: { id: string; name: string; color: string }[] }>('tags?limit=100')).items;

  /** The names of the organization's tags, in name order. */
  const tagListNow = async () => (await tagsNow()).map(({ name }) => name).sort();

  /** The names of the tags on document `id`, in name order. */
  const tagNamesOn = async (id: string) =>
    (await read<{ tags: { name: string }[] }>(`documents/${id}`)).tags
      .map(({ name }) => name)
      .sort();

  /** Uploads `bytes` as the PDF `name`; answers its document id. */
  async function uploadPdf(name: string, bytes = invoicePdf()): Promise<string> {
    const uploaded = await harness.upload([filePart(name, bytes, 'application/pdf')]);
    expect(uploaded.status).toBe(201);
    return String(uploaded.body.id);
  }

  /** The requests the fake got that are about the file `name`. */
  const sentAbout = (name: string) =>
    fake.received.filter(({ body }) => body.includes(`File name: ${name}`));

  it('lists AI as an official plugin, available, with PaperStack’s version and the scope it asks for', async () => {
    expect(await ai()).toMatchObject({
      name: 'ai',
      displayName: 'AI',
      description:
        "Suggests a title, a description, tags and field values for each new document, and fills them in on its own only where you set it to. To do this it sends the document's file name and text, and the words the OCR plugin reads in scans and photos, to the AI provider you choose, with the names of your organization's tags, fields and field options, so with a cloud provider that text and those names leave this server.",
      version: paperstackVersion,
      paperstack: paperstackVersion,
      scopes: ['documents:write', 'tags:write'],
      official: 'yes',
      state: 'available',
      installed: null,
      settingsSection: { key: 'connection', title: 'Connection' },
    });
  });

  it('can’t be turned on before the built-in OCR it needs', async () => {
    expect((await post('ai/install')).status).toBe(200);

    const refused = await post('ai/enable', { approvedScopes: ['documents:write', 'tags:write'] });

    expect(refused).toMatchObject({
      status: 409,
      body: { code: 'plugin_needs_plugins', needs: [{ name: 'ocr', problem: 'not_installed' }] },
    });
  });

  it('turns on approving documents:write once OCR is on, not held off for the missing key', async () => {
    // Auto OCR off: these text files never need OCR's words.
    expect((await post('ocr/install')).status).toBe(200);
    const saved = await callPlugin(harness.url, harness.cookie, 'PATCH', 'ocr/settings', {
      settings: { autoOcr: false },
    });
    expect(saved.status).toBe(200);
    expect((await post('ocr/enable', { approvedScopes: ['documents:write'] })).status).toBe(200);
    expect(
      (await post('ai/enable', { approvedScopes: ['documents:write', 'tags:write'] })).status,
    ).toBe(200);

    expect(await ai()).toMatchObject({ state: 'enabled', unmetNeeds: [], problems: [] });
  });

  it('is held off as Needs OCR while OCR is off, and runs again once it is back on', async () => {
    expect(await post('ocr/disable')).toMatchObject({
      status: 409,
      body: { code: 'plugin_is_needed' },
    });
    expect((await post('ocr/disable', { holdOffDependents: true })).status).toBe(200);
    expect(await ai()).toMatchObject({
      state: 'enabled',
      unmetNeeds: [{ name: 'ocr', range: `>=${paperstackVersion}`, problem: 'off' }],
    });

    expect((await post('ocr/enable', { approvedScopes: ['documents:write'] })).status).toBe(200);
    expect(await ai()).toMatchObject({ state: 'enabled', unmetNeeds: [] });
  });

  it('answers the Connection box: not set up yet, the API key missing', async () => {
    const notSetUp = { setUp: false, provider: 'openai', model: 'gpt-6-luna', missing: 'apiKey' };
    expect(await runCall('connection', {})).toEqual({
      status: 200,
      body: { answer: { ...notSetUp, lastProblem: null } },
    });
  });

  it('refuses Suggest plainly while it isn’t set up, and the audit log shows who ran Suggest', async () => {
    const uploaded = await harness.upload([
      filePart('invoice-1042.txt', 'INVOICE 1042', 'text/plain'),
    ]);
    const id = uploaded.body['id'] as string;

    const response = await runCall('suggest', { documentId: id });

    expect(response.status).toBe(502);
    expect(response.body).toMatchObject({
      code: 'plugin_call_failed',
      detail: 'AI isn’t set up yet. An Owner or Admin can set it up in Settings → Plugins → AI.',
    });
    const entries = await readAuditLog(harness.url, harness.cookie);
    expect(entries.filter(({ activity }) => activity === 'plugin.call_run')).toEqual([
      expect.objectContaining({
        doer: expect.objectContaining({ kind: 'person', userId: harness.owner.userId }) as unknown,
        subject: { kind: 'document', id, name: 'invoice-1042' },
        details: { plugin: 'ai', pluginName: 'AI', call: 'suggest', label: 'Suggest' },
      }),
    ]);
    expect(fake.received).toEqual([]);
    // Deleted for good, so its words, read a moment later, start no run once AI is set up.
    await callApi(harness.url, harness.cookie, 'DELETE', `/api/v1/documents/${id}`);
    await callApi(harness.url, harness.cookie, 'DELETE', `/api/v1/trash/${id}`);
  });

  it('says the model answered on Test connection, once pointed at another server with a key', async () => {
    const saved = await callPlugin(harness.url, harness.cookie, 'PATCH', 'ai/settings', {
      settings: { provider: 'other', address: fake.address, model: 'llama3.2', apiKey: key },
    });
    expect(saved.status).toBe(200);

    expect(await runCall('test-connection', {})).toEqual({
      status: 200,
      body: { answer: { connected: true, line: 'Connected: llama3.2 answered.' } },
    });
    expect(fake.placesOf(key)).toEqual(['authorization header']);
  });

  it('suggests a title and a description for a new text invoice, from its file name and text, the key sent only as Authorization: Bearer', async () => {
    fake.answerWith({ answer });

    invoice = await uploadPdf('scan-0193.pdf');

    await waitUntil(async () => {
      expect(await suggestionsOn(invoice)).toMatchObject({
        run: { state: 'done', reason: null },
        now: { title: 'scan-0193', description: '' },
        suggestions: [
          { kind: 'title', value: answer.title, state: 'suggested' },
          { kind: 'description', value: answer.description, state: 'suggested' },
        ],
      });
    });
    const sent = sentAbout('scan-0193.pdf');
    expect(sent).toHaveLength(1);
    const [request] = sent;
    expect(request?.path).toBe('/v1/chat/completions');
    expect(request?.headers.authorization).toBe(`Bearer ${key}`);
    expect(request?.body).toContain('File name: scan-0193.pdf');
    for (const words of ['Northwind Supplies', 'Invoice INV-2041', 'Total: 4,250.00']) {
      expect(request?.body).toContain(words);
    }
    // In every request so far, Test connection's too: the key only ever in the Authorization header.
    expect(new Set(fake.placesOf(key))).toEqual(new Set(['authorization header']));
  });

  it('lets a Member accept the title with a small edit, written and logged as theirs through AI', async () => {
    const { suggestions } = await suggestionsOn(invoice, memberCookie);
    const title = suggestions.find(({ kind }) => kind === 'title');
    const edited = 'Invoice INV-2041, Northwind Supplies';
    const before = new Set((await readAuditLog(harness.url, harness.cookie)).map(({ id }) => id));

    // As the section does: the value written through the section's api as the Member, then recorded.
    const written = await asSection(memberCookie, 'PATCH', `documents/${invoice}`, {
      title: edited,
    });
    expect(written.status).toBe(200);
    expect(
      await runCall(
        'decide',
        { documentId: invoice, input: { accept: [{ id: title?.id, value: edited }] } },
        memberCookie,
      ),
    ).toMatchObject({ status: 200 });

    expect(await suggestionsOn(invoice, memberCookie)).toMatchObject({
      now: { title: edited },
      suggestions: [
        { kind: 'title', value: edited, state: 'accepted', edited: true },
        { kind: 'description', state: 'suggested' },
      ],
    });
    const entries = (await readEntriesWithEvents(harness.url, harness.cookie)).filter(
      ({ id }) => !before.has(id),
    );
    expect(
      entries.map(({ activity, doer, throughPlugin }) => ({
        activity,
        doer: { kind: doer.kind, userId: doer.userId },
        throughPlugin,
      })),
    ).toEqual(
      expect.arrayContaining([
        {
          activity: 'document.edited',
          doer: { kind: 'person', userId: member.userId },
          throughPlugin: 'ai',
        },
        {
          activity: 'plugin.call_run',
          doer: { kind: 'person', userId: member.userId },
          throughPlugin: null,
        },
      ]),
    );
  });

  it('refuses a Viewer’s Suggest, sending nothing, though they see the suggestions', async () => {
    const before = fake.received.length;

    expect(await runCall('suggest', { documentId: invoice }, viewerCookie)).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect(await suggestionsOn(invoice, viewerCookie)).toMatchObject({
      suggestions: [{ state: 'accepted' }, { state: 'suggested' }],
    });
    expect(fake.received).toHaveLength(before);
  });

  describe('on tags', () => {
    /** The Acme invoice, once uploaded with the tags made. */
    let acmeInvoice: string;

    /** The Acme invoice's tag suggestions, by name, as `cookie`'s holder sees them. */
    async function tagsOn(cookie = harness.cookie) {
      const { tags } = await suggestionsOn(acmeInvoice, cookie);
      return Object.fromEntries(tags.map((tag) => [tag.name, tag]));
    }

    /** Adds tag `tagId` to the Acme invoice as AI's section does, as `cookie`'s holder. */
    const addTag = (cookie: string, tagId: string | null | undefined) =>
      asSection(cookie, 'PUT', `documents/${acmeInvoice}/tags/${String(tagId)}`);

    /** The Owner's audit entries that make or add a tag, with who did them and through what. */
    const tagEntries = async () =>
      (await readEntriesWithEvents(harness.url, harness.cookie))
        .filter(({ activity }) => activity === 'tag.created' || activity === 'document.tag_added')
        .map(({ activity, doer, throughPlugin, subject }) => ({
          activity,
          doer: { kind: doer.kind, userId: doer.userId },
          throughPlugin,
          subject: subject.name,
        }));

    it('suggests “invoice”, “Acme” as acme and the new “Q3-2026” for an Acme invoice, the fake having received both tag names, creating no tag', async () => {
      for (const [name, color] of [
        ['invoice', 'red'],
        ['acme', 'green'],
      ]) {
        const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/tags', {
          name,
          color,
        });
        expect(made.status).toBe(201);
      }
      fake.answerWith({ answer: taggedAnswer });

      acmeInvoice = await uploadPdf('acme-q3.pdf');

      await waitUntil(async () => {
        expect(await suggestionsOn(acmeInvoice)).toMatchObject({
          run: { state: 'done' },
          tags: [
            { name: 'invoice', color: 'red', new: false, state: 'suggested' },
            { name: 'acme', color: 'green', new: false, state: 'suggested' },
            { name: 'Q3-2026', tagId: null, color: null, new: true, state: 'suggested' },
          ],
        });
      });
      const [request] = sentAbout('acme-q3.pdf');
      const { messages } = JSON.parse(request?.body ?? '{}') as { messages: { content: string }[] };
      expect(messages[0]?.content.split('\n')).toEqual(expect.arrayContaining(['invoice', 'acme']));
      expect(await tagListNow()).toEqual(['acme', 'invoice']);
    });

    it('refuses a Viewer’s Accept, changing nothing', async () => {
      const { invoice: tag } = await tagsOn(viewerCookie);

      const added = await addTag(viewerCookie, tag?.tagId);
      const created = await asSection(viewerCookie, 'POST', 'tags', { name: 'Q3-2026' });
      const recorded = await runCall(
        'decide',
        { documentId: acmeInvoice, input: { accept: [{ id: tag?.id, tagId: tag?.tagId }] } },
        viewerCookie,
      );

      expect([added.status, created.status]).toEqual([403, 403]);
      expect(recorded).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
      expect(await tagNamesOn(acmeInvoice)).toEqual([]);
      expect(await tagListNow()).toEqual(['acme', 'invoice']);
      expect(Object.values(await tagsOn()).map(({ state }) => state)).toEqual([
        'suggested',
        'suggested',
        'suggested',
      ]);
    });

    it('lets a Member accept “invoice” and the new “Q3-2026”, created only then in one of the 12 colours, as the Member through AI, never by the plugin', async () => {
      const shown = await tagsOn(memberCookie);
      const existing = shown['invoice'];
      const fresh = shown['Q3-2026'];
      const before = await tagEntries();

      // As the section does: the existing tag added as the Member; the new one matched again to
      // today's tags, created as the Member with no colour, and added; then both recorded.
      const addedExisting = await addTag(memberCookie, existing?.tagId);
      const matched = await runCall(
        'match-tag',
        { documentId: acmeInvoice, input: { id: fresh?.id } },
        memberCookie,
      );
      const created = await asSection(memberCookie, 'POST', 'tags', { name: 'Q3-2026' });
      const madeId = String(created.body['id']);
      const addedMade = await addTag(memberCookie, madeId);
      const recorded = await runCall(
        'decide',
        {
          documentId: acmeInvoice,
          input: {
            accept: [
              { id: existing?.id, tagId: existing?.tagId },
              { id: fresh?.id, tagId: madeId },
            ],
          },
        },
        memberCookie,
      );

      expect(matched).toEqual({ status: 200, body: { answer: { tagId: null } } });
      expect([addedExisting.status, created.status, addedMade.status]).toEqual([200, 201, 200]);
      expect(recorded.status).toBe(200);
      expect(await tagNamesOn(acmeInvoice)).toEqual(['Q3-2026', 'invoice']);
      const made = (await tagsNow()).find(({ name }) => name === 'Q3-2026');
      expect(tagColors).toContain(made?.color);
      expect(await tagsOn()).toMatchObject({
        invoice: { state: 'accepted' },
        'Q3-2026': { tagId: madeId, color: made?.color, state: 'accepted' },
        acme: { state: 'suggested' },
      });
      const byMember = { doer: { kind: 'person', userId: member.userId }, throughPlugin: 'ai' };
      const after = await tagEntries();
      expect(after.slice(0, after.length - before.length)).toEqual([
        { activity: 'document.tag_added', ...byMember, subject: 'acme-q3' },
        { activity: 'tag.created', ...byMember, subject: 'Q3-2026' },
        { activity: 'document.tag_added', ...byMember, subject: 'acme-q3' },
      ]);
      // The two tags made through the api by the Owner, and nothing ever by AI's own token.
      const byOwner = {
        doer: { kind: 'person', userId: harness.owner.userId },
        throughPlugin: null,
      };
      expect(after.filter(({ doer }) => doer.userId !== member.userId)).toEqual([
        { activity: 'tag.created', ...byOwner, subject: 'acme' },
        { activity: 'tag.created', ...byOwner, subject: 'invoice' },
      ]);
    });

    it('never brings back the rejected “Acme” after “Suggest again”', async () => {
      // "Suggest again" is offered once newer words are read: here OCR's, from "Run OCR".
      await expectTesseract();
      const { acme } = await tagsOn(memberCookie);
      const rejected = await runCall(
        'decide',
        { documentId: acmeInvoice, input: { reject: [acme?.id] } },
        memberCookie,
      );
      expect(rejected.status).toBe(200);
      const ocr = await runCall('run-ocr', { documentId: acmeInvoice }, memberCookie, 'ocr');
      expect(ocr.status).toBe(200);
      await waitUntil(async () => {
        expect(await suggestionsOn(acmeInvoice)).toMatchObject({ newerWords: true });
      });
      const sent = sentAbout('acme-q3.pdf').length;

      const again = await runCall('suggest', { documentId: acmeInvoice }, memberCookie);

      expect(again.status).toBe(200);
      await waitUntil(async () => {
        expect(sentAbout('acme-q3.pdf')).toHaveLength(sent + 1);
        expect((await suggestionsOn(acmeInvoice)).run?.state).toBe('done');
      });
      const { tags } = await suggestionsOn(acmeInvoice);
      expect(tags.map(({ name, state }) => `${name} (${state})`).sort()).toEqual([
        'Q3-2026 (accepted)',
        'acme (rejected)',
        'invoice (accepted)',
      ]);
      expect(await tagNamesOn(acmeInvoice)).toEqual(['Q3-2026', 'invoice']);
    });
  });

  it('tries a provider’s 500 again, ending done with the suggestions', async () => {
    fake.answerInTurn({ serverError: 500 }, { answer });

    const id = await uploadPdf('retried.pdf');

    await waitUntil(async () => {
      expect(await suggestionsOn(id)).toMatchObject({
        run: { state: 'done', reason: null },
        suggestions: [{ value: answer.title }, { value: answer.description }],
      });
    });
    expect(sentAbout('retried.pdf')).toHaveLength(2);
  });

  it('fails the run at once on a refused key, the key in no table, job data, failed try, audit entry, event or call answer, the provider’s error text only in the failed item', async () => {
    fake.answerWith('keyRefused');

    const id = await uploadPdf('refused.pdf');

    await waitUntil(async () => {
      expect(await suggestionsOn(id)).toMatchObject({
        run: { state: 'failed', reason: 'keyRefused' },
        suggestions: [],
      });
    });
    expect(sentAbout('refused.pdf')).toHaveLength(1);
    // OpenAI's 401 message repeats the key's first 8 characters: "sk-test-".
    const shown = key.slice(0, 8);
    const kept = JSON.stringify([
      await harness.sql('select * from plugin_ai.ai_runs'),
      await harness.sql('select * from plugin_ai.ai_suggestions'),
      await harness.sql('select * from plugin_job_runs'),
      await readEntriesWithEvents(harness.url, harness.cookie),
      await suggestionsOn(id),
    ]);
    expect(kept).not.toContain(shown);
    expect(kept).not.toContain('Incorrect API key');
    const items = JSON.stringify(await harness.sql('select error from plugin_job_items'));
    expect(items).toMatch(/Your API key was refused\..*Incorrect API key provided: \[secret\]/u);
    expect(items).not.toContain(shown);
  });

  it('never sends a document again once trashed between tries, its run skipped when restored', async () => {
    fake.answerWith({ serverError: 500 });

    const id = await uploadPdf('trashed.pdf');
    await waitUntil(() => {
      expect(sentAbout('trashed.pdf')).toHaveLength(1);
    });
    expect(
      (await callApi(harness.url, harness.cookie, 'DELETE', `/api/v1/documents/${id}`)).status,
    ).toBe(204);
    fake.answerWith({ answer });

    await waitUntil(async () => {
      const { body } = await callPlugin(harness.url, harness.cookie, 'GET', 'ai/runs');
      expect(body.liveRuns).toEqual([]);
    });
    expect(
      (await callApi(harness.url, harness.cookie, 'POST', `/api/v1/trash/${id}/restore`)).status,
    ).toBe(204);
    expect(await suggestionsOn(id)).toMatchObject({ run: { state: 'skipped' }, suggestions: [] });
    expect(sentAbout('trashed.pdf')).toHaveLength(1);
  });
});
