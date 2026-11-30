// Tries AI's real provider code by hand against a real AI provider, OpenAI or a local Ollama, with
// one sample invoice, a small sample tag list and the demo's fields (Invoice Number, Invoice Date,
// Due Date, Customer, Total) with a small select field, asked as AI asks (the same instructions
// and schema), and prints the title, the description, the suggested tags, each marked existing or
// new as AI matches them, and the field values AI keeps once it checked them as PaperStack does. Never run by `pnpm check` or CI, which only ever talk
// to the fake AI server: run it before a release when the provider code changed (docs/releasing.md).
//
//   OPENAI_API_KEY=sk-… pnpm --filter @paperstack/plugin-ai try-provider openai
//   pnpm --filter @paperstack/plugin-ai try-provider ollama
//
// AI_MODEL picks another model (gpt-6-luna with OpenAI, llama3.2 with Ollama when not set), and
// AI_ADDRESS another server address (http://localhost:11434/v1 for Ollama when not set). The key
// is read from the shell only, and never printed. It runs the built code: `try-provider` builds
// the plugin first.
import type * as Provider from '../src/ai-provider.js';
import type * as Errors from '../src/provider-error.js';
import type * as Fields from '../src/suggested-fields.js';
import type * as Tags from '../src/suggested-tags.js';
import type * as Asking from '../src/title-and-description.js';

const built = (file: string) => new URL(`../dist/${file}`, import.meta.url).href;
const { providerFor } = (await import(built('ai-provider.js'))) as typeof Provider;
const { ProviderError } = (await import(built('provider-error.js'))) as typeof Errors;
const { askSuggestions } = (await import(built('title-and-description.js'))) as typeof Asking;
const { keptTagsOf, sentTagsOf } = (await import(built('suggested-tags.js'))) as typeof Tags;
const { keptFieldValuesOf, sentFieldsOf } = (await import(
  built('suggested-fields.js')
)) as typeof Fields;

const which = process.argv[2];
if (which !== 'openai' && which !== 'ollama') {
  console.error('Say which provider to try: openai or ollama.');
  process.exit(1);
}

const openAi = which === 'openai';
const env = (name: string) => process.env[name]?.trim() || undefined;

const provider = providerFor({
  provider: openAi ? 'openai' : 'other',
  address: env('AI_ADDRESS') ?? 'http://localhost:11434/v1',
  model: env('AI_MODEL') ?? (openAi ? 'gpt-6-luna' : 'llama3.2'),
  apiKey: env(openAi ? 'OPENAI_API_KEY' : 'AI_API_KEY'),
});

/** A sample text invoice, as its file name and words. */
const invoice = [
  'File name: invoice-1042.pdf',
  '',
  'Acme Corporation, 12 Harbour Road, Bristol',
  'INVOICE #1042   Date: 2026-10-14   Due: 2026-11-13',
  'Bill to: Northwind Supplies Ltd',
  '20 x A4 paper boxes   £4.50   £90.00',
  '2 x Toner cartridge   £38.00  £76.00',
  'Total due: £166.00',
].join('\n');

/** A small sample of an organization's tags, the most-used first; the invoice already has "paid". */
const tags: Tags.ListedTag[] = [
  ['invoice', 12],
  ['acme', 7],
  ['paid', 5],
  ['receipt', 4],
  ['contract', 2],
  ['Q2-2026', 1],
].map(([name, documentCount], index) => ({
  id: `tag-${String(index)}`,
  name: String(name),
  color: 'blue',
  documentCount: Number(documentCount),
}));
const onDocument = new Set(['tag-2']);

/** The demo's fields, all empty on the invoice, and a small select field, in field order. */
const fields: Fields.ApiField[] = [
  { id: 'field-0', name: 'Invoice Number', type: 'text', documentCount: 9 },
  { id: 'field-1', name: 'Invoice Date', type: 'date', documentCount: 9 },
  { id: 'field-2', name: 'Due Date', type: 'date', documentCount: 9 },
  { id: 'field-3', name: 'Customer', type: 'text', documentCount: 9 },
  { id: 'field-4', name: 'Total', type: 'number', documentCount: 9 },
  {
    id: 'field-5',
    name: 'Currency',
    type: 'select',
    documentCount: 9,
    options: ['EUR', 'GBP', 'USD'].map((name, index) => ({
      id: `option-${String(index)}`,
      name,
      color: 'blue',
      documentCount: 3,
    })),
  },
];
const sentFields = sentFieldsOf(fields, new Set(), new Set());

/** A kept value as a person reads it: a select's option by its name. */
function shownValue(fieldId: string, value: string): string {
  const field = fields.find(({ id }) => id === fieldId);
  const options = field && 'options' in field ? field.options : [];
  return options.find(({ id }) => id === value)?.name ?? value;
}

console.log(`Asking ${provider.model} at ${provider.address}…`);
try {
  const answer = await askSuggestions(provider, {
    sent: { text: invoice, cut: false },
    asked: {
      title: true,
      description: true,
      tags: { ...sentTagsOf(tags, onDocument), newTags: true },
      fields: sentFields,
    },
    signal: AbortSignal.timeout(25_000),
  });
  const named = new Map(tags.map(({ id, name }) => [id, name]));
  const kept = keptTagsOf(answer.tags, tags, onDocument, []).map((tag) =>
    tag.kind === 'new' ? `${tag.name} (new)` : (named.get(tag.tagId) ?? tag.tagId),
  );
  console.log(`Title: ${answer.title ?? ''}`);
  console.log(`Description: ${answer.description ?? ''}`);
  console.log(`Tags the AI answered: ${JSON.stringify(answer.tags)}`);
  console.log(`Tags AI keeps: ${kept.join(', ') || 'none'}`);
  console.log(`Fields the AI answered: ${JSON.stringify(answer.fields)}`);
  const names = new Map(fields.map(({ id, name }) => [id, name]));
  const keptFields = keptFieldValuesOf(answer.fields, sentFields);
  console.log(
    `Field values AI keeps: ${
      keptFields
        .map(
          ({ fieldId, value }) =>
            `${names.get(fieldId) ?? fieldId} = ${shownValue(fieldId, value)}`,
        )
        .join('; ') || 'none'
    }`,
  );
} catch (error) {
  if (!(error instanceof ProviderError)) throw error;
  console.error(`Failed: ${error.problem} (${error.kind}).`);
  process.exit(1);
}
