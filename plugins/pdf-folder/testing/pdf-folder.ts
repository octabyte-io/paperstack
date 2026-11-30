// File PDFs into a folder's own test helpers on the SDK's test environment: start it, upload and
// tag documents, read back where they are, and change what PaperStack answers the plugin where the
// test environment can't (another caller making the folder first, PaperStack not answering).
import { readFileSync } from 'node:fs';

import type { HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';
import {
  createTestEnvironment,
  type TestEnvironment,
  type TestSettings,
} from '@octabyte-io/paperstack-plugin-sdk/testing';

import pdfFolder from '../src/index.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')) as {
  scopes: string[];
};

/** The api-client the plugin is handed as `ctx.api`. */
type Api = HandlerContext['api'];

/** A change to what PaperStack answers the plugin: its `ctx.api`, made over. */
export type ApiChange = (api: Api) => Api;

/** The plugin, its handler handed `ctx.api` as `change` makes it over. */
function changedPlugin(change: ApiChange): typeof pdfFolder {
  const onTagged = pdfFolder.events?.['document.tagged'];
  if (onTagged === undefined) throw new Error('The plugin has no handler of document.tagged');
  return {
    ...pdfFolder,
    events: {
      'document.tagged': (event, ctx) => onTagged(event, { ...ctx, api: change(ctx.api) }),
    },
  };
}

/**
 * File PDFs installed and on in a fresh organization, with `scopes` approved and `settings` saved,
 * PaperStack's answers changed by `change`, if given.
 */
export const startPdfFolder = ({
  scopes = manifest.scopes,
  settings = {},
  change,
}: { scopes?: string[]; settings?: TestSettings; change?: ApiChange } = {}) =>
  createTestEnvironment({
    plugin: change ? changedPlugin(change) : pdfFolder,
    manifest: { ...manifest, scopes },
    settings,
  });

/** `api` with `area`'s methods `methods` put in place of its own. */
export function overriding<Area extends keyof Api>(
  api: Api,
  area: Area,
  methods: Partial<Api[Area]>,
): Api {
  const changed = Object.assign(Object.create(api[area]) as Api[Area], methods);
  return Object.assign(Object.create(api) as Api, { [area]: changed });
}

/**
 * PaperStack's refusal `code` saying `detail`, answered `409` unless `status` says otherwise, as
 * the api-client throws it (`PaperStackError`).
 */
export function refusal(code: string, detail: string, status = 409): Error {
  return Object.assign(new Error(`${code}: ${detail}`), {
    name: 'PaperStackError',
    status,
    code,
    detail,
  });
}

/** Uploads PDF `name` as the Owner, and answers its document's id. */
export async function upload(ps: TestEnvironment, name: string): Promise<string> {
  const file = new File(['made up'], name, { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  return id;
}

/** The id of the tag `name`, made by the Owner when there is none. */
async function tagNamed(ps: TestEnvironment, name: string): Promise<string> {
  const { items } = await ps.person.tags.list();
  const found = items.find((tag) => tag.name === name);
  return found?.id ?? (await ps.person.tags.create({ body: { name } })).id;
}

/** Puts each tag `names` on document `id` as the Owner, making the missing ones. */
export async function tag(ps: TestEnvironment, id: string, ...names: string[]): Promise<void> {
  for (const name of names) {
    await ps.person.documents.addTag({ path: { id, tagId: await tagNamed(ps, name) } });
  }
}

/** Takes tag `name` off document `id` as the Owner. */
export async function untag(ps: TestEnvironment, id: string, name: string): Promise<void> {
  await ps.person.documents.removeTag({ path: { id, tagId: await tagNamed(ps, name) } });
}

/** Makes folder `name` as the Owner, at the top or in folder `parentId`, and answers its id. */
export async function addFolder(
  ps: TestEnvironment,
  name: string,
  parentId: string | null = null,
): Promise<string> {
  return (await ps.person.folders.create({ body: { name, parentId } })).id;
}

/** The name of the folder document `id` is in, `null` at the top. */
export async function folderOf(ps: TestEnvironment, id: string): Promise<string | null> {
  return (await ps.person.documents.get({ path: { id } })).folder?.name ?? null;
}

/** Every folder, as "<the folder it is in, or top>/<name>", A to Z. */
export async function folderPaths(ps: TestEnvironment): Promise<string[]> {
  const { items } = await ps.person.folders.list();
  const names = new Map(items.map((folder) => [folder.id, folder.name]));
  return items
    .map(
      (folder) =>
        `${folder.parentId === null ? 'top' : (names.get(folder.parentId) ?? '?')}/${folder.name}`,
    )
    .sort();
}

/** The plugin's changes to documents: each `PATCH` of one it made. */
export const movesOf = (ps: TestEnvironment) =>
  ps.apiCalls.filter(
    (call) => call.method === 'PATCH' && call.path.startsWith('/api/v1/documents/'),
  );
