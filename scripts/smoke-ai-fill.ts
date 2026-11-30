// AI's settings in `pnpm smoke` (scripts/smoke.ts), on the built images, right after
// scripts/smoke-ai.ts, with AI on and pointed at the fake AI server and OCR on with Auto OCR: the
// owner sets Title, Tags and Fields to Fill in automatically with `paperstack plugin settings ai
// --set …` (Description left on Suggest), with the tags "invoice" and "acme" and the five invoice
// fields made. The scanned invoice uploaded as invoice.pdf gets its title, both tags and all five
// values filled in by AI itself once OCR has read it, while its description and the new "Q3-2026"
// wait, "Q3-2026" never created. The owner then runs the "Suggest with AI" list action on three
// text documents through the api: its run finishes with all three done, each document's AI run
// asked for. Last, those documents, tags and fields are deleted and AI uninstalled with its data,
// so no later upload is sent.
import { invoiceFullAnswer as fullAnswer, invoiceScanPdf } from '@paperstack/config/test-files';
import {
  aiCall,
  fakeAnswers,
  scanSuggestingSeconds,
  suggestingSeconds,
  aiTagNames,
  tagReady,
} from './smoke-ai.ts';
import { everyItem } from './smoke-backup-view.ts';
import { composeResult } from './smoke-compose.ts';
import { uploadOnce } from './smoke-file-texts.ts';
import { deleteForGood, expectEqual, get, post, remove, step } from './smoke-http.ts';

/** The five fields of an invoice, as the organization makes them. */
const fullFields = [
  { name: 'Customer', type: 'text' },
  { name: 'Invoice Number', type: 'text' },
  { name: 'Invoice Date', type: 'date' },
  { name: 'Due Date', type: 'date' },
  { name: 'Total', type: 'number' },
] as const;

/** What AI's `suggestions` call answers about the values it filled in itself, and its last run. */
interface Fills {
  run: { state: string; startedHow: string } | null;
  suggestions: { kind: string; state: string }[];
  filled: { kind: string; value: string; state: string }[];
  tags: { name: string; tagId: string | null; state: string }[];
}

const fillsOf = async (cookie: string, documentId: string) =>
  (await aiCall(cookie, 'suggestions', { documentId })).body.answer as Fills;

/** `docker compose exec -T api paperstack <args>` on the smoke stack: its exit code. */
async function paperstack(args: string[]): Promise<number | null> {
  const ran = await composeResult(['exec', '-T', 'api', 'paperstack', ...args], {
    stdout: 'pipe',
    stderr: 'inherit',
  });
  return ran.status;
}

/**
 * The five invoice fields as the owner (`cookie`): each one already there by that name and type (the
 * browser tests leave "Customer", which the search steps use later, and others), else made now.
 * Answers their ids by name, and the ids of those made here, which are deleted after.
 */
async function fullFieldsReady(
  cookie: string,
): Promise<{ ids: Record<string, string>; made: string[] }> {
  const ids: Record<string, string> = {};
  const made: string[] = [];
  const there = (await everyItem('/api/v1/fields', cookie)) as {
    id: string;
    name: string;
    type: string;
  }[];
  // Sent once: trying again would be refused as a name taken.
  await step(
    'Customer, Invoice Number, Invoice Date, Due Date and Total are there, made through POST /api/v1/fields where missing',
    async () => {
      for (const { name, type } of fullFields) {
        const found = there.find((field) => field.name.toLowerCase() === name.toLowerCase());
        if (found) {
          expectEqual(found.type, type, `the type of the ${name} already there`);
          ids[name] = found.id;
          continue;
        }
        const answer = await post('/api/v1/fields', { name, type }, cookie);
        expectEqual(answer.status, 201, `POST status for ${name}`);
        ids[name] = (JSON.parse(answer.body) as { id: string }).id;
        made.push(ids[name]);
      }
    },
    0,
  );
  return { ids, made };
}

/**
 * The owner (`cookie`) runs the "Suggest with AI" list action on `documentIds`: its run finishes
 * with every one done, and each document's last AI run was asked for, not started by its upload.
 */
async function listActionFinishes(cookie: string, documentIds: string[]): Promise<void> {
  let runId = '';
  // Sent once: each start is a run of its own.
  await step(
    'POST /api/v1/plugin-list-actions/ai/suggest-with-ai starts Suggest with AI on 3 documents',
    async () => {
      const started = await post(
        '/api/v1/plugin-list-actions/ai/suggest-with-ai',
        { documentIds },
        cookie,
      );
      expectEqual(started.status, 200, 'POST status');
      runId = (JSON.parse(started.body) as { id: string }).id;
    },
    0,
  );
  await step(
    'its run finishes with all 3 done, each document’s AI run asked for',
    async () => {
      const read = await get(`/api/v1/plugin-list-actions/ai/runs/${runId}`, cookie);
      expectEqual(read.status, 200, 'GET /api/v1/plugin-list-actions/{plugin}/runs/{run} status');
      const { state, itemCount, doneCount, failedCount } = JSON.parse(read.body) as Record<
        string,
        unknown
      >;
      expectEqual(
        { state, itemCount, doneCount, failedCount },
        { state: 'finished', itemCount: 3, doneCount: 3, failedCount: 0 },
        'the run',
      );
      for (const id of documentIds) {
        const { run } = await fillsOf(cookie, id);
        expectEqual(
          { state: run?.state, startedHow: run?.startedHow },
          { state: 'done', startedHow: 'asked' },
          'its AI run',
        );
      }
    },
    suggestingSeconds,
  );
}

/**
 * With Title, Tags and Fields set to Fill in automatically through the command line, as the owner
 * (`cookie`): the scanned invoice.pdf gets its title, the tags "invoice" and "acme" and the five
 * values filled in by AI, its description and the new "Q3-2026" waiting; then "Suggest with AI"
 * runs on three text documents. Everything it made is deleted after, and AI uninstalled.
 */
export async function aiFillsIn(cookie: string): Promise<void> {
  const me = await get('/api/v1/me', cookie);
  const { email } = (JSON.parse(me.body) as { user: { email: string } }).user;
  await step(
    'paperstack plugin settings ai --set title=fill --set tags=fill --set fields=fill saves them, Description left on Suggest',
    async () => {
      const set = ['title', 'tags', 'fields'].flatMap((key) => ['--set', `${key}=fill`]);
      expectEqual(
        await paperstack(['plugin', 'settings', 'ai', ...set, '--as', email]),
        0,
        'exit code',
      );
      const read = await get('/api/v1/plugins/ai/settings', cookie);
      const { settings } = JSON.parse(read.body) as {
        settings: { key: string; value?: unknown }[];
      };
      expectEqual(
        ['title', 'description', 'tags', 'fields'].map(
          (key) => settings.find((each) => each.key === key)?.value ?? null,
        ),
        ['fill', null, 'fill', 'fill'],
        'title, description, tags and fields',
      );
    },
    0,
  );
  const tags = [await tagReady(cookie, 'invoice'), await tagReady(cookie, 'acme')];
  const { ids: fieldIds, made: fieldsMade } = await fullFieldsReady(cookie);
  await fakeAnswers({ answer: fullAnswer });
  const invoice = await uploadOnce(cookie, { name: 'invoice.pdf', bytes: await invoiceScanPdf() });
  await step(
    'AI fills in the scanned invoice’s title, the tags “invoice” and “acme” and the five fields itself, once OCR has read it',
    async () => {
      const shown = await fillsOf(cookie, invoice);
      expectEqual(shown.run?.state, 'done', 'its AI run');
      const read = await get(`/api/v1/documents/${invoice}`, cookie);
      const document = JSON.parse(read.body) as {
        title: string;
        description: string;
        tags: { name: string }[];
        values: { fieldId: string; value: unknown }[];
      };
      expectEqual(
        {
          title: document.title,
          description: document.description,
          tags: aiTagNames(document.tags.map(({ name }) => name)),
          values: fullFields.map(
            ({ name }) => document.values.find(({ fieldId }) => fieldId === fieldIds[name])?.value,
          ),
        },
        {
          title: fullAnswer.title,
          description: '',
          tags: ['acme', 'invoice'],
          values: ['Acme Corporation', 'INV-2041', '2026-09-20', '2026-10-20', '4250.00'],
        },
        'the invoice',
      );
      expectEqual(
        shown.filled.map(({ kind, state }) => `${kind} (${state})`),
        ['title', 'tag', 'tag', 'field', 'field', 'field', 'field', 'field'].map(
          (kind) => `${kind} (filled)`,
        ),
        'filled in',
      );
    },
    scanSuggestingSeconds,
  );
  await step('the description and the new tag “Q3-2026” wait, “Q3-2026” not created', async () => {
    const shown = await fillsOf(cookie, invoice);
    expectEqual(
      {
        values: shown.suggestions.map(({ kind, state }) => ({ kind, state })),
        tags: shown.tags.map(({ name, tagId, state }) => ({ name, tagId, state })),
      },
      {
        values: [{ kind: 'description', state: 'suggested' }],
        tags: [{ name: 'Q3-2026', tagId: null, state: 'suggested' }],
      },
      'waiting',
    );
    const made = await get(`/api/v1/tags?name=${encodeURIComponent('Q3-2026')}`, cookie);
    expectEqual((JSON.parse(made.body) as { items: unknown[] }).items, [], 'tags named Q3-2026');
  });
  const texts: string[] = [];
  for (const n of [1042, 1043, 1044]) {
    const words = `INVOICE ${String(n)}\nAcme Corporation\n`;
    texts.push(
      await uploadOnce(cookie, { name: `invoice-${String(n)}.txt`, bytes: Buffer.from(words) }),
    );
  }
  await step(
    'the three text documents’ own AI runs, started by their uploads, are done',
    async () => {
      for (const id of texts) expectEqual((await fillsOf(cookie, id)).run?.state, 'done', 'run');
    },
    suggestingSeconds,
  );
  await listActionFinishes(cookie, texts);
  for (const id of [invoice, ...texts]) await deleteForGood(cookie, id);
  await step(
    'the tags and fields these steps made are deleted',
    async () => {
      for (const { id } of tags.filter(({ made }) => made)) {
        expectEqual((await remove(`/api/v1/tags/${id}`, cookie)).status, 204, 'tag delete status');
      }
      for (const id of fieldsMade) {
        expectEqual(
          (await remove(`/api/v1/fields/${id}`, cookie)).status,
          204,
          'field delete status',
        );
      }
    },
    0,
  );
  await step(
    'AI is turned off and uninstalled with its data',
    async () => {
      expectEqual(
        (await post('/api/v1/plugins/ai/disable', {}, cookie)).status,
        200,
        'disable status',
      );
      expectEqual(
        (await remove('/api/v1/plugins/ai?data=delete', cookie)).status,
        204,
        'uninstall status',
      );
    },
    0,
  );
}
