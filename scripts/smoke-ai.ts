// The AI plugin in `pnpm smoke` (scripts/smoke.ts), on the built images, through the api: with
// OCR, which AI needs, already on (scripts/smoke-ocr.ts runs first), the owner installs the
// built-in AI and turns it on, approving documents:write, and points it at the
// smoke stack's fake AI server (compose.smoke.yaml) as "Other server" with a key; Test connection
// says the model answered. With the tag "invoice" made, an uploaded text invoice (Northwind
// Supplies, Invoice INV-2041) gets a title and a description suggestion, and the tags "invoice"
// and the new "Q3-2026", the fake having received its file name and words with the key only as
// `Authorization: Bearer`. The Member accepts the title with a small edit through AI's section
// (the document takes it), the Viewer's "Suggest" is refused with 403, and the key comes back in no
// settings answer. The owner accepts both tags the way the section does: the document carries
// both, and "Q3-2026" was created with the owner as doer, through AI. With a text field "Smoke
// invoice number" and a date field "Smoke invoice date" made, the invoice also gets a value
// suggestion for each, the fake having been asked for both; the owner accepts both through AI's
// section, and the document holds both, the audit log naming the owner, through AI. A scanned invoice PDF, its
// words only in its picture, gets suggestions too once OCR (Auto OCR on) has read it, the fake
// having received the words OCR read ("INV-2041"). Then both invoices are deleted for good and the
// two tags and two fields deleted, AI left on for scripts/smoke-ai-fill.ts, which runs next.
import {
  invoiceAnswer as answer,
  invoicePdf,
  invoiceScanPdf,
  smokeFakeAiAddress as fakeAddress,
} from '@paperstack/config/test-files';
import { uploadOnce } from './smoke-file-texts.ts';
import {
  deleteForGood,
  expectEqual,
  get,
  patch,
  post,
  remove,
  signIn,
  step,
  webUrl,
} from './smoke-http.ts';
import { smokeMember } from './smoke-plugin-points.ts';
import { everyItem } from './smoke-backup-view.ts';

/** Where compose.smoke.yaml publishes the fake AI server's control address (127.0.0.1 only). */
const fakeAiUrl = 'http://127.0.0.1:8998/fake';

/** The key the owner saves: made up, as the fake takes any. */
const key = 'sk-smoke-7d41b9e0c2';

/** How long a suggestion may take: the worker reads the PDF's words, then starts AI's process. */
export const suggestingSeconds = 120;

/** How long a scan's suggestion may take: OCR reads its picture first. */
export const scanSuggestingSeconds = 240;

/** One request the fake got. */
interface FakeRequest {
  path: string;
  headers: Record<string, string>;
  body: string;
}

/** Every request the fake got so far, oldest first. */
async function fakeReceived(): Promise<FakeRequest[]> {
  return (await (await fetch(`${fakeAiUrl}/received`)).json()) as FakeRequest[];
}

/** Has the fake answer every request from now on with `given`. */
export async function fakeAnswers(given: unknown): Promise<void> {
  const set = await fetch(`${fakeAiUrl}/answer`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(given),
  });
  expectEqual(set.status, 204, 'PUT /fake/answer status');
}

/** AI's call `call` with `body`, as `cookie`'s holder: its status and its body. */
export async function aiCall(
  cookie: string,
  call: string,
  body: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const answered = await post(`/api/v1/plugin-calls/ai/${call}`, body, cookie);
  return { status: answered.status, body: JSON.parse(answered.body) as Record<string, unknown> };
}

/** The fields the invoice gets values for, and the values the fake answers for them. */
const invoiceFields = [
  { name: 'Smoke invoice number', type: 'text', value: 'INV-2041' },
  { name: 'Smoke invoice date', type: 'date', value: '2026-09-20' },
] as const;

/**
 * What the fake answers for the invoice: the title and description, an existing tag and a new one,
 * and a value for each of `invoiceFields` (other fields the smoke made are left out).
 */
const taggedAnswer = {
  ...answer,
  tags: ['invoice', 'Q3-2026'],
  fields: invoiceFields.map(({ name, value }) => ({ field: name, values: [value] })),
};

interface Suggestions {
  run: { state: string } | null;
  now: { title: string };
  suggestions: { id: string; kind: string; value: string; state: string }[];
  tags: { id: string; name: string; tagId: string | null; new: boolean; state: string }[];
  fields: { id: string; fieldId: string; name: string; value: string; state: string }[];
}

/** A call to the api at `path` as AI's section makes it, as `cookie`'s holder: through AI. */
const throughAi = (cookie: string, method: string, path: string, body?: unknown) =>
  fetch(`${webUrl}${path}`, {
    method,
    headers: {
      cookie,
      'paperstack-plugin': 'ai',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const suggestionsOf = async (cookie: string, documentId: string) =>
  (await aiCall(cookie, 'suggestions', { documentId })).body.answer as Suggestions;

/** Installs AI, turns it on and points it at the fake, as the owner (`cookie`). */
async function aiIsSetUp(cookie: string): Promise<void> {
  // Each sent once: trying again would be refused as done already.
  await step(
    'POST /api/v1/plugins/ai/install installs the built-in AI, and enable turns it on approving documents:write',
    async () => {
      expectEqual(
        (await post('/api/v1/plugins/ai/install', {}, cookie)).status,
        200,
        'install status',
      );
      const enabled = await post(
        '/api/v1/plugins/ai/enable',
        { approvedScopes: ['documents:write', 'tags:write'] },
        cookie,
      );
      expectEqual(enabled.status, 200, 'enable status');
    },
    0,
  );
  await step(
    'PATCH /api/v1/plugins/ai/settings points AI at the fake AI server with a key, which no answer repeats',
    async () => {
      const saved = await patch(
        '/api/v1/plugins/ai/settings',
        { settings: { provider: 'other', address: fakeAddress, model: 'llama3.2', apiKey: key } },
        cookie,
      );
      expectEqual(saved.status, 200, 'PATCH status');
      const read = await get('/api/v1/plugins/ai/settings', cookie);
      expectEqual(
        [saved.body, read.body].some((body) => body.includes(key)),
        false,
        'the key in an answer',
      );
    },
  );
  await step('Test connection says the fake’s model answered', async () => {
    await fakeAnswers({ answer: { ok: true } });
    expectEqual(
      await aiCall(cookie, 'test-connection', {}),
      { status: 200, body: { answer: { connected: true, line: 'Connected: llama3.2 answered.' } } },
      'test-connection',
    );
  });
}

/**
 * A scanned invoice PDF with no file text gets suggestions once OCR (on, with Auto OCR) reads its
 * picture, as the owner (`cookie`): the fake got the words OCR read. Deleted for good after.
 */
async function scannedInvoiceGetsSuggestions(cookie: string): Promise<void> {
  const before = (await fakeReceived()).length;
  const scan = await uploadOnce(cookie, { name: 'scan-0194.pdf', bytes: await invoiceScanPdf() });
  await step(
    'the scanned invoice gets a title and a description suggestion once OCR has read it',
    async () => {
      const shown = await suggestionsOf(cookie, scan);
      expectEqual(
        shown.suggestions.map(({ kind, state }) => ({ kind, state })),
        [
          { kind: 'title', state: 'suggested' },
          { kind: 'description', state: 'suggested' },
        ],
        'suggestions',
      );
    },
    scanSuggestingSeconds,
  );
  await step('the fake got the words OCR read on the scan, “INV-2041” among them', async () => {
    const sent = (await fakeReceived()).slice(before);
    expectEqual(sent.length, 1, 'requests about the scan');
    const has = (words: string) => sent[0]?.body.includes(words) ?? false;
    expectEqual(['File name: scan-0194.pdf', 'INV-2041'].filter(has).length, 2, 'what was sent');
  });
  await deleteForGood(cookie, scan);
}

/** A tag the AI steps put on documents: its id, and whether they made it (and so delete it after). */
export interface UsedTag {
  id: string;
  made: boolean;
}

/**
 * The tag `name` for the AI steps, as the owner (`cookie`): the one already there under that name in
 * any case (the browser tests leave "Invoice"), else made now; answers it.
 */
export async function tagReady(cookie: string, name: string): Promise<UsedTag> {
  const tags = (await everyItem('/api/v1/tags', cookie)) as { id: string; name: string }[];
  const there = tags.find((tag) => tag.name.toLowerCase() === name.toLowerCase());
  if (there) return { id: there.id, made: false };
  let id = '';
  // Sent once: trying again would be refused as a name taken.
  await step(
    `POST /api/v1/tags makes the tag “${name}”`,
    async () => {
      const made = await post('/api/v1/tags', { name, color: 'red' }, cookie);
      expectEqual(made.status, 201, 'POST status');
      id = (JSON.parse(made.body) as { id: string }).id;
    },
    0,
  );
  return { id, made: true };
}

/**
 * A document's tag `names` as the AI steps compare them: in lower case and sorted, as a tag's name is
 * matched in any case, and without Auto-tag's "Scans", which it puts on each PDF meanwhile (it is on,
 * its PDF tag renamed, since the plugin settings steps).
 */
export const aiTagNames = (names: string[]) =>
  names
    .map((name) => name.toLowerCase())
    .filter((name) => name !== 'scans')
    .sort();

/** Makes `invoiceFields` as the owner (`cookie`); answers their ids, in order. */
async function fieldsMade(cookie: string): Promise<string[]> {
  const ids: string[] = [];
  // Sent once: trying again would be refused as a name taken.
  await step(
    'POST /api/v1/fields makes the text field “Smoke invoice number” and the date field “Smoke invoice date”',
    async () => {
      for (const { name, type } of invoiceFields) {
        const made = await post('/api/v1/fields', { name, type }, cookie);
        expectEqual(made.status, 201, `POST status for ${name}`);
        ids.push((JSON.parse(made.body) as { id: string }).id);
      }
    },
    0,
  );
  return ids;
}

/**
 * The owner (`cookie`) accepts the waiting field value suggestions `fields` on document
 * `documentId` as the section does: each value written through AI, then all recorded. The
 * document holds both values, and the audit log names the owner, through AI, as who set them.
 */
async function ownerAcceptsFields(
  cookie: string,
  documentId: string,
  fields: Suggestions['fields'],
): Promise<void> {
  // Sent once, as the section does: a decided suggestion can't be accepted again.
  await step(
    'the owner accepts the suggested invoice number and date through AI’s section, and the document holds both',
    async () => {
      for (const { fieldId, value } of fields) {
        const path = `/api/v1/documents/${documentId}/fields/${fieldId}`;
        const written = await throughAi(cookie, 'PUT', path, { value });
        expectEqual(written.status, 200, 'PUT /api/v1/documents/{id}/fields/{fieldId} status');
      }
      const accept = fields.map(({ id, value }) => ({ id, value }));
      const decided = await aiCall(cookie, 'decide', { documentId, input: { accept } });
      expectEqual(decided.status, 200, 'decide status');
      const document = await get(`/api/v1/documents/${documentId}`, cookie);
      const held = (JSON.parse(document.body) as { values: { fieldId: string; value: unknown }[] })
        .values;
      expectEqual(
        fields.map(({ fieldId }) => held.find((each) => each.fieldId === fieldId)?.value),
        invoiceFields.map(({ value }) => value),
        'its values',
      );
      const states = (await suggestionsOf(cookie, documentId)).fields.map(({ state }) => state);
      expectEqual(states, ['accepted', 'accepted'], 'field suggestions');
    },
    0,
  );
  await step('the audit log names the owner, through AI, as who set both values', async () => {
    const me = await get('/api/v1/me', cookie);
    const { id: ownerId } = (JSON.parse(me.body) as { user: { id: string } }).user;
    const log = await get(
      `/api/v1/audit-entries?activity=document.field_set&subject=${documentId}`,
      cookie,
    );
    const entries = (
      JSON.parse(log.body) as {
        items: { doer: { kind: string; userId: string | null }; throughPlugin: string | null }[];
      }
    ).items;
    const byOwner = { kind: 'person', userId: ownerId, throughPlugin: 'ai' };
    expectEqual(
      entries.map(({ doer, throughPlugin }) => ({
        kind: doer.kind,
        userId: doer.userId,
        throughPlugin,
      })),
      [byOwner, byOwner],
      'document.field_set entries',
    );
  });
}

/**
 * The owner (`cookie`) accepts the waiting tag suggestions `tags` on document `documentId` as the
 * section does: an existing tag added through AI; a new one matched again to today's tags,
 * created through AI with no colour, then added; then both recorded. Answers the new tag's id.
 */
async function ownerAcceptsTags(
  cookie: string,
  documentId: string,
  tags: Suggestions['tags'],
): Promise<string> {
  let newTag = '';
  // Sent once: a second create would be refused as a name taken.
  await step(
    'the owner accepts “invoice” and the new “Q3-2026” through AI’s section, and the document carries both',
    async () => {
      const accept: { id: string; tagId: string }[] = [];
      for (const tag of tags) {
        let tagId = tag.tagId ?? '';
        if (tag.new) {
          const matched = await aiCall(cookie, 'match-tag', { documentId, input: { id: tag.id } });
          expectEqual(matched, { status: 200, body: { answer: { tagId: null } } }, 'match-tag');
          const created = await throughAi(cookie, 'POST', '/api/v1/tags', { name: tag.name });
          expectEqual(created.status, 201, 'POST /api/v1/tags status');
          tagId = ((await created.json()) as { id: string }).id;
          newTag = tagId;
        }
        const added = await throughAi(
          cookie,
          'PUT',
          `/api/v1/documents/${documentId}/tags/${tagId}`,
        );
        expectEqual(added.status, 200, 'PUT /api/v1/documents/{id}/tags/{tagId} status');
        accept.push({ id: tag.id, tagId });
      }
      const decided = await aiCall(cookie, 'decide', { documentId, input: { accept } });
      expectEqual(decided.status, 200, 'decide status');
      const document = await get(`/api/v1/documents/${documentId}`, cookie);
      const carried = (JSON.parse(document.body) as { tags: { name: string }[] }).tags;
      expectEqual(aiTagNames(carried.map(({ name }) => name)), ['invoice', 'q3-2026'], 'its tags');
      const states = (await suggestionsOf(cookie, documentId)).tags.map(({ state }) => state);
      expectEqual(states, ['accepted', 'accepted'], 'tag suggestions');
    },
    0,
  );
  await step('the audit log names the owner, through AI, as who created “Q3-2026”', async () => {
    const me = await get('/api/v1/me', cookie);
    const { id: ownerId } = (JSON.parse(me.body) as { user: { id: string } }).user;
    const log = await get(`/api/v1/audit-entries?activity=tag.created&subject=${newTag}`, cookie);
    const entries = (
      JSON.parse(log.body) as {
        items: { doer: { kind: string; userId: string | null }; throughPlugin: string | null }[];
      }
    ).items;
    expectEqual(
      entries.map(({ doer, throughPlugin }) => ({
        kind: doer.kind,
        userId: doer.userId,
        throughPlugin,
      })),
      [{ kind: 'person', userId: ownerId, throughPlugin: 'ai' }],
      'tag.created entries',
    );
  });
  return newTag;
}

/**
 * AI on the built images, as the owner (`cookie`) and the Viewer (`viewerCookie`), with the
 * Member the earlier steps invited; leaves AI on and its documents, tags and fields deleted.
 */
export async function aiSuggests(cookie: string, viewerCookie: string): Promise<void> {
  await aiIsSetUp(cookie);
  const invoiceTag = await tagReady(cookie, 'invoice');
  const fieldIds = await fieldsMade(cookie);
  await fakeAnswers({ answer: taggedAnswer });
  const before = (await fakeReceived()).length;
  const invoice = await uploadOnce(cookie, { name: 'scan-0193.pdf', bytes: invoicePdf() });
  let shown: Suggestions | undefined;
  await step(
    'the invoice gets a title and a description suggestion, the tags “invoice” and the new “Q3-2026”, and an invoice number and date, from the fake AI server',
    async () => {
      shown = await suggestionsOf(cookie, invoice);
      expectEqual(
        {
          values: shown.suggestions.map(({ kind, value, state }) => ({ kind, value, state })),
          tags: shown.tags.map(({ name, tagId, state }) => ({
            name: name.toLowerCase(),
            tagId,
            state,
          })),
          fields: shown.fields.map(({ fieldId, value, state }) => ({ fieldId, value, state })),
        },
        {
          values: [
            { kind: 'title', value: answer.title, state: 'suggested' },
            { kind: 'description', value: answer.description, state: 'suggested' },
          ],
          tags: [
            { name: 'invoice', tagId: invoiceTag.id, state: 'suggested' },
            { name: 'q3-2026', tagId: null, state: 'suggested' },
          ],
          fields: invoiceFields.map(({ value }, index) => ({
            fieldId: fieldIds[index],
            value,
            state: 'suggested',
          })),
        },
        'suggestions',
      );
    },
    suggestingSeconds,
  );
  await step(
    'the fake got the invoice’s file name and words, the key only as Authorization: Bearer',
    async () => {
      const sent = (await fakeReceived()).slice(before);
      expectEqual(sent.length, 1, 'requests about the invoice');
      const [request] = sent;
      expectEqual(request?.path, '/v1/chat/completions', 'path');
      expectEqual(request?.headers['authorization'], `Bearer ${key}`, 'Authorization header');
      const has = (words: string) => request?.body.includes(words) ?? false;
      expectEqual(
        ['File name: scan-0193.pdf', 'Northwind Supplies', 'Invoice INV-2041'].filter(has).length,
        3,
        'what was sent',
      );
      expectEqual(has(key), false, 'the key in the body');
      const { messages } = JSON.parse(request?.body ?? '{}') as { messages: { content: string }[] };
      const lines = (messages[0]?.content ?? '').split('\n');
      const asked = invoiceFields.filter(({ name }) =>
        lines.some((line) => line.startsWith(JSON.stringify(name))),
      );
      expectEqual(asked.length, 2, 'the invoice fields asked for');
    },
  );
  const edited = 'Invoice INV-2041, Northwind Supplies';
  const memberCookie = await signIn(smokeMember.email, smokeMember.password);
  // Sent once, as the section does: the edited title written through AI as the Member, then recorded.
  await step(
    'the Member accepts the title with a small edit through AI’s section, and the document takes it',
    async () => {
      const title = shown?.suggestions.find(({ kind }) => kind === 'title');
      const written = await throughAi(memberCookie, 'PATCH', `/api/v1/documents/${invoice}`, {
        title: edited,
      });
      expectEqual(written.status, 200, 'PATCH status');
      const decided = await aiCall(memberCookie, 'decide', {
        documentId: invoice,
        input: { accept: [{ id: title?.id, value: edited }] },
      });
      expectEqual(decided.status, 200, 'decide status');
      const now = await suggestionsOf(memberCookie, invoice);
      expectEqual(
        { title: now.now.title, states: now.suggestions.map(({ state }) => state) },
        { title: edited, states: ['accepted', 'suggested'] },
        'after Accept',
      );
    },
    0,
  );
  await step('Suggest from a Viewer gets 403 not_allowed, sending nothing', async () => {
    const sentBefore = (await fakeReceived()).length;
    const refused = await aiCall(viewerCookie, 'suggest', { documentId: invoice });
    expectEqual(
      { status: refused.status, code: refused.body.code },
      { status: 403, code: 'not_allowed' },
      'the Viewer’s suggest',
    );
    expectEqual((await fakeReceived()).length, sentBefore, 'requests to the fake');
  });
  const newTag = await ownerAcceptsTags(cookie, invoice, shown?.tags ?? []);
  await ownerAcceptsFields(cookie, invoice, shown?.fields ?? []);
  await scannedInvoiceGetsSuggestions(cookie);
  await deleteForGood(cookie, invoice);
  await step(
    'the tags “Q3-2026” and, when these steps made it, “invoice” are deleted',
    async () => {
      for (const id of [...(invoiceTag.made ? [invoiceTag.id] : []), newTag]) {
        expectEqual((await remove(`/api/v1/tags/${id}`, cookie)).status, 204, 'delete status');
      }
    },
    0,
  );
  await step(
    'the fields “Smoke invoice number” and “Smoke invoice date” are deleted',
    async () => {
      for (const id of fieldIds) {
        expectEqual((await remove(`/api/v1/fields/${id}`, cookie)).status, 204, 'delete status');
      }
    },
    0,
  );
}
