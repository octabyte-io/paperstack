// AI's own test helpers on the SDK's test environment: start it with settings saved, and ask its
// calls as the people of the test organization.
import {
  createTestEnvironment,
  type TestEnvironment,
  type TestSettings,
} from '@octabyte-io/paperstack-plugin-sdk/testing';

import manifest from '../manifest.json' with { type: 'json' };
import ai from '../src/index.js';

/** A fresh test environment takes a few seconds to start on a busy computer. */
export const slow = { timeout: 60_000 };

/** AI installed in a fresh organization, its scopes approved and `settings` saved: on. */
export const startAi = ({ settings }: { settings?: TestSettings } = {}) =>
  createTestEnvironment({
    plugin: ai,
    manifest,
    ...(settings === undefined ? {} : { settings }),
  });

/** What AI's `connection` call answers on its settings page, asked by `as` (the Owner when left out). */
export const connectionOf = (ps: TestEnvironment, as: TestEnvironment['person'] = ps.person) =>
  ps.plugin.call('connection', { where: 'settings', as });

/** What AI's `test-connection` call answers on its settings page, asked by `as` (the Owner when left out). */
export const testConnectionOf = (ps: TestEnvironment, as: TestEnvironment['person'] = ps.person) =>
  ps.plugin.call('test-connection', { where: 'settings', as });

/** A key as a test saves it, to look for where it went. */
export const testKey = 'sk-test-4f1c9e2b7a';

/** AI's settings for the fake AI server at `address`: Other server, its address, a key saved. */
export const fakeSettings = (address: string) => ({
  provider: 'other',
  address,
  model: 'llama3.2',
  apiKey: testKey,
});

/** Uploads a PDF named `name` as `as` (the Owner when left out); answers its document id. */
export async function upload(
  ps: TestEnvironment,
  name: string,
  as: TestEnvironment['person'] = ps.person,
): Promise<string> {
  const file = new File(['%PDF-1.7'], name, { type: 'application/pdf' });
  const { id } = await as.documents.upload({ body: { file } });
  return id;
}

/** Uploads a JPG picture named `name` as the Owner; answers its document id. */
export async function uploadPicture(ps: TestEnvironment, name: string): Promise<string> {
  const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], name, { type: 'image/jpeg' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  return id;
}

/** Adds a new version of document `id`, a PDF named `name`, or a JPG picture for a `.jpg` name. */
export async function newVersion(ps: TestEnvironment, id: string, name: string): Promise<void> {
  const file = name.endsWith('.jpg')
    ? new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe1])], name, { type: 'image/jpeg' })
    : new File(['%PDF-1.7 again'], name, { type: 'application/pdf' });
  await ps.person.versions.add({ path: { id }, body: { file } });
}

/**
 * What AI's `suggestions` call answers on document `documentId`, the "AI suggestions" section's
 * state, asked by `as` (the Owner when left out).
 */
export const suggestionsOf = (
  ps: TestEnvironment,
  documentId: string,
  as: TestEnvironment['person'] = ps.person,
) => ps.plugin.call('suggestions', { documentId, as });

/**
 * What AI's `suggest` call ("Suggest with AI") answers on document `documentId`, pressed by `as`
 * (the Owner when left out).
 */
export const suggest = (
  ps: TestEnvironment,
  documentId: string,
  as: TestEnvironment['person'] = ps.person,
) => ps.plugin.call('suggest', { documentId, as });

/** An invoice's words, as tests set them. */
const invoiceText = 'INVOICE 1042\nAcme Corporation\nTotal due: 1,200.00 EUR';

/** What the fake AI server answers in tests that need suggestions made. */
export const invoiceAnswer = {
  title: 'Invoice 1042 from Acme Corporation',
  description: 'Acme Corporation invoice 1042 for 1,200.00 EUR.',
  tags: [],
};

/**
 * Uploads "invoice-1042.pdf" as the Owner and lets AI suggest for it once its words are read
 * (AI set up for the fake AI server); answers its document id.
 */
export async function suggestedUpload(ps: TestEnvironment): Promise<string> {
  const id = await upload(ps, 'invoice-1042.pdf');
  ps.setText(id, invoiceText);
  await ps.settle();
  return id;
}

/** One suggestion as the `suggestions` call answers it. */
export interface AnsweredSuggestion {
  readonly id: string;
  readonly kind: 'title' | 'description';
  readonly value: string;
  readonly state: string;
  readonly edited: boolean;
  readonly decidedAt: string | null;
  readonly decidedBy: { readonly you: boolean; readonly name: string | null } | null;
}

/** The title and the description suggestion of document `documentId`, as `as` is answered them. */
export async function suggestionsByKind(
  ps: TestEnvironment,
  documentId: string,
  as: TestEnvironment['person'] = ps.person,
) {
  const { suggestions } = (await suggestionsOf(ps, documentId, as)) as unknown as {
    suggestions: AnsweredSuggestion[];
  };
  const of = (kind: AnsweredSuggestion['kind']) => {
    const found = suggestions.find((each) => each.kind === kind);
    if (found === undefined) throw new Error(`No ${kind} suggestion.`);
    return found;
  };
  return { title: of('title'), description: of('description') };
}

/** What AI's `decide` call answers on document `documentId` for `input`, asked by `as`. */
export const decide = (
  ps: TestEnvironment,
  documentId: string,
  input: {
    readonly accept?: readonly {
      readonly id: string;
      readonly value?: string;
      readonly tagId?: string;
    }[];
    readonly reject?: readonly string[];
    readonly reopen?: readonly string[];
    readonly drop?: readonly string[];
  },
  as: TestEnvironment['person'] = ps.person,
) => ps.plugin.call('decide', { documentId, input: { ...input }, as });

/**
 * What AI's `undo` call answers on document `documentId` for filled line `id`, the value already
 * put back on the document, asked by `as` (the Owner when left out).
 */
export const undo = (
  ps: TestEnvironment,
  documentId: string,
  id: string,
  as: TestEnvironment['person'] = ps.person,
) => ps.plugin.call('undo', { documentId, input: { id }, as });

/** One tag suggestion as the `suggestions` call answers it. */
export interface AnsweredTag {
  readonly id: string;
  readonly state: string;
  readonly tagId: string | null;
  readonly name: string;
  readonly color: string | null;
  readonly new: boolean;
  readonly decidedAt: string | null;
  readonly decidedBy: { readonly you: boolean; readonly name: string | null } | null;
}

/** The tag suggestions of document `documentId`, as `as` (the Owner when left out) is answered them. */
export async function tagsOf(
  ps: TestEnvironment,
  documentId: string,
  as: TestEnvironment['person'] = ps.person,
): Promise<AnsweredTag[]> {
  const { tags } = (await suggestionsOf(ps, documentId, as)) as unknown as { tags: AnsweredTag[] };
  return tags;
}

/** The state of each tag suggestion of document `id`, by name. */
export const statesOf = async (ps: TestEnvironment, id: string) =>
  Object.fromEntries((await tagsOf(ps, id)).map(({ name, state }) => [name, state]));

/** The names of the tags document `id` carries now. */
export const tagNamesOf = async (ps: TestEnvironment, id: string) =>
  (await ps.person.documents.get({ path: { id } })).tags.map(({ name }) => name);

/** The organization's tag names, A to Z. */
export const tagListOf = async (ps: TestEnvironment) =>
  (await ps.person.tags.list({ query: { sort: 'name' } })).items.map(({ name }) => name);

/** The tag changes in the audit log: what, who made them, and the plugin they came through. */
export const tagEntriesOf = async (ps: TestEnvironment) =>
  (
    await ps.person.auditLog.list({
      query: { activity: ['document.tag_added', 'document.tag_removed'] },
    })
  ).items.map(({ activity, doer, throughPlugin }) => ({
    activity,
    by: doer.name,
    kind: doer.kind,
    throughPlugin,
  }));

/** The tag creations in the audit log: who made them, and the plugin they came through. */
export const createdEntriesOf = async (ps: TestEnvironment) =>
  (await ps.person.auditLog.list({ query: { activity: ['tag.created'] } })).items.map(
    ({ doer, throughPlugin }) => ({ by: doer.name, kind: doer.kind, throughPlugin }),
  );

/** One field value suggestion as the `suggestions` call answers it. */
export interface AnsweredField {
  readonly id: string;
  readonly state: string;
  readonly fieldId: string;
  /** The field's current name. */
  readonly name: string;
  readonly type: string;
  readonly value: string;
  /** The document's value in the field now; null when it is empty. */
  readonly now: string | null;
  readonly edited: boolean;
  readonly decidedAt: string | null;
  readonly decidedBy: { readonly you: boolean; readonly name: string | null } | null;
}

/** The field value suggestions of document `documentId`, as `as` (the Owner when left out) is answered them. */
export async function fieldsOf(
  ps: TestEnvironment,
  documentId: string,
  as: TestEnvironment['person'] = ps.person,
): Promise<AnsweredField[]> {
  const { fields } = (await suggestionsOf(ps, documentId, as)) as unknown as {
    fields: AnsweredField[];
  };
  return fields;
}
