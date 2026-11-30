// A person's view of an install through the api, for the backup pass of `pnpm smoke`
// (scripts/smoke-backup.ts): taken before the backup and again after the restore, which must find
// it the same. Each document, its versions, each version's file (by SHA-256) and file text (OCR's
// words with it), OCR's status and AI's suggestions; and the tags and the fields.
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { uploadOnce } from './smoke-file-texts.ts';
import { downloadFile, expectEqual, get, post, sha256, step } from './smoke-http.ts';

/** JSON of `GET path` as `cookie`, which must answer 200. */
async function read(path: string, cookie: string): Promise<unknown> {
  const answer = await get(path, cookie);
  expectEqual(answer.status, 200, `GET ${path} status`);
  return JSON.parse(answer.body) as unknown;
}

/** Every item of the paged list at `path` (cursor by cursor), as `cookie`. */
export async function everyItem(path: string, cookie: string): Promise<unknown[]> {
  const items: unknown[] = [];
  let cursor: string | null = null;
  do {
    const query: string = cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`;
    const page = (await read(`${path}?limit=100${query}`, cookie)) as {
      items: unknown[];
      nextCursor: string | null;
    };
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return items;
}

/** What plugin call `plugin`/`call` answers for document `documentId`, as `cookie`. */
export async function pluginCall(cookie: string, plugin: string, call: string, documentId: string) {
  const answered = await post(`/api/v1/plugin-calls/${plugin}/${call}`, { documentId }, cookie);
  expectEqual(answered.status, 200, `${plugin} ${call} status`);
  return JSON.parse(answered.body) as { answer: unknown };
}

/** A document uploaded before the backup, and the SHA-256 of each of its versions, oldest first. */
export interface Kept {
  id: string;
  name: string;
  versions: string[];
}

/** Uploads `bytes` as `name` once, as `cookie`; the document kept, with its first version. */
export async function keep(cookie: string, name: string, bytes: Buffer): Promise<Kept> {
  return { id: await uploadOnce(cookie, { name, bytes }), name, versions: [sha256(bytes)] };
}

/**
 * What plugin call `plugin`/`call` answers for document `documentId`, without `justAdded`, which
 * says only whether the version came in the last minute.
 */
async function pluginAnswer(cookie: string, plugin: string, call: string, documentId: string) {
  const { answer } = await pluginCall(cookie, plugin, call, documentId);
  return { ...(answer as Record<string, unknown>), justAdded: undefined };
}

/**
 * The view of `documents` as `cookie`'s holder sees them through the api, with the tags on them
 * (Auto-tag also tags other uploads) and the fields.
 */
export async function viewOf(cookie: string, documents: Kept[]): Promise<unknown> {
  const view: Record<string, unknown> = { fields: await read('/api/v1/fields', cookie) };
  const tagIds = new Set<string>();
  for (const { id, name, versions } of documents) {
    const files: unknown[] = [];
    for (const number of versions.map((_, index) => index + 1)) {
      const at = `/api/v1/documents/${id}/versions/${String(number)}`;
      const { status, sha256: file } = await downloadFile(cookie, id, number);
      files.push({ status, file, text: await read(`${at}/text`, cookie) });
    }
    const document = (await read(`/api/v1/documents/${id}`, cookie)) as { tags: { id: string }[] };
    for (const tag of document.tags) tagIds.add(tag.id);
    view[name] = {
      document,
      versions: await everyItem(`/api/v1/documents/${id}/versions`, cookie),
      files,
      ocr: await pluginAnswer(cookie, 'ocr', 'status', id),
      ai: await pluginAnswer(cookie, 'ai', 'suggestions', id),
    };
  }
  const tags = (await everyItem('/api/v1/tags', cookie)) as { id: string }[];
  view['tags'] = tags.filter(({ id }) => tagIds.has(id));
  return view;
}

/**
 * The view of `documents` once the plugins' work on them is done (two views taken 5 seconds apart
 * are the same), as `who` (`cookie`'s holder) sees it.
 */
export async function settledViewOf(
  cookie: string,
  documents: Kept[],
  who: string,
): Promise<unknown> {
  let view = await viewOf(cookie, documents);
  await step(
    `${who}’s view of every document, version, tag, field and suggestion is taken, settled`,
    async () => {
      await sleep(5000);
      const again = await viewOf(cookie, documents);
      const settled = isDeepStrictEqual(again, view);
      view = again;
      expectEqual(settled, true, 'the same view 5 seconds later');
    },
    180,
  );
  return view;
}
