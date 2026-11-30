import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanPicture } from '@paperstack/config/test-files';
import { startFakeAiServer } from '@paperstack/plugin-ai/testing/fake-ai-server.js';
import { expect, vi } from 'vitest';
import { Secrets, SecretsKey } from '../secrets/secrets.js';
import { backupSetup, backupsIn, putFile } from './backups.js';
import { runCommand as paperstack } from './fake-terminal.js';
import { valueCalls } from './fields.js';
import { callApi, readApi as read } from './folder-access.js';
import { stepsOn } from './plugin-event-steps.js';
import {
  callPlugin,
  type PluginStack,
  roomyPluginTimings,
  shortJobTimings,
  startPluginStack,
} from './plugin-stack.js';
import { TestPluginsFolder } from './plugins-folder.js';
import { queryTestDatabase } from './postgres.js';
import { RecordingLogger } from './recording-logger.js';
import { testSecretsKey } from './test-api-env.js';
import { filePart } from './upload-harness.js';
import { signInAs } from './users.js';

// Each release keeps a tiny real backup that every later version must restore (ADR 0152). This
// file holds the tiny install such a backup is made of, as today's code makes it, and the one
// check every kept backup must pass once restored: through `/api/v1` as the owner, with SQL only
// for what the api never shows (plugin data rows, a plugin secret still unlocking).
//
// Everything in `kept` is frozen: the kept backups were made with it, so changing a value breaks
// every one of them. The kept backups were made under the test secrets key, so it is frozen too.

/** Where each release's kept backup lives: `<version>/<backup name>.tar`. */
const releaseBackupsFolder = fileURLToPath(new URL('../backups/release-backups/', import.meta.url));

/** What the tiny install holds, the same for every release. Frozen: see above. */
const kept = {
  owner: { email: 'Ann@Example.com', password: 'correct horse battery staple' },
  /** A scan with no words of its own: OCR reads "Delivery to Bristol" in it, then AI suggests. */
  scan: { fileName: 'Delivery scan.png', title: 'Delivery scan', word: 'Bristol', tag: 'Image' },
  /** A letter with two versions, a tag of its own besides Auto-tag's, and a field value. */
  letter: {
    fileName: 'Letter.txt',
    title: 'Letter',
    versions: ['Dear Ann, the first draft.\n', 'Dear Ann, the second draft.\n'],
    tags: ['Kept', 'Text'],
    field: { name: 'Reference', value: 'REF-0152' },
  },
  /** The plugins that keep data, under names no other test file uses. */
  ai: 'release-ai',
  autoTag: 'release-auto-tag',
  /** AI's API key, the plugin secret. */
  apiKey: 'sk-release-backup-0152',
  aiAnswer: {
    title: 'Delivery to Bristol',
    description: 'A delivery note for a parcel sent to Bristol.',
    tags: [],
    fields: [],
  },
} as const;

/** One kept release backup. */
export interface KeptBackup {
  /** The release that made it. */
  version: string;
  file: string;
}

/** Every kept release backup, by release, oldest first (none before the first is kept). */
export function keptReleaseBackups(): KeptBackup[] {
  if (!existsSync(releaseBackupsFolder)) return [];
  return readdirSync(releaseBackupsFolder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .flatMap((version) =>
      readdirSync(join(releaseBackupsFolder, version))
        .filter((name) => name.endsWith('.tar'))
        .map((name) => ({ version, file: join(releaseBackupsFolder, version, name) })),
    );
}

/** Keeps `file` as release `version`'s backup, replacing one kept for that release before. */
export function keepReleaseBackup(file: string, version: string): string {
  const folder = join(releaseBackupsFolder, version);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const target = join(folder, basename(file));
  copyFileSync(file, target);
  return target;
}

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 90_000, interval: 250 });

/** Answers the JSON body of `method path` with `body` as `cookie`, failing unless it is a 2xx. */
async function change<T>(
  url: string,
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const answer = await callApi(url, cookie, method, path, body);
  expect(answer.status, `${method} ${path}: ${answer.text}`).toBeLessThan(300);
  return (answer.text ? JSON.parse(answer.text) : {}) as T;
}

/**
 * Makes the tiny install of ADR 0152 with today's code, on the real api and worker with the
 * built OCR, AI (on its fake server) and Auto-tag, and backs it up with `paperstack backup`.
 * Answers the backup's path. The plugins' built code is left out of the backup's plugins folder
 * (the Hello example stands in), so it stays a few KB: a real server's OCR and AI are built into
 * the image, never in the backup, and their data and Auto-tag's are what is kept.
 */
export async function makeReleaseBackup(): Promise<string> {
  const folder = TestPluginsFolder.make();
  await folder.addOcr();
  await folder.addAi(kept.ai);
  await folder.addAutoTag(kept.autoTag);
  const fake = await startFakeAiServer();
  fake.answerWith({ answer: kept.aiAnswer });
  let stack: PluginStack | undefined;
  try {
    stack = await startPluginStack({
      folder,
      timings: roomyPluginTimings(),
      jobTimings: shortJobTimings({ itemLimitMs: 30_000 }),
      apiLogger: new RecordingLogger(),
      workerLogger: new RecordingLogger(),
    });
    return await fillAndBackUp(stack, fake.address);
  } finally {
    await stack?.stop();
    await fake[Symbol.asyncDispose]();
  }
}

/** Fills `stack` with the tiny install, AI asking the fake at `aiAddress`; answers its backup. */
async function fillAndBackUp(stack: PluginStack, aiAddress: string): Promise<string> {
  const steps = stepsOn(() => stack);
  const { url, cookie } = stack;
  await steps.turnOn('ocr', ['documents:write']);
  await steps.turnOn(kept.ai, ['documents:write', 'tags:write']);
  await steps.turnOn(kept.autoTag, ['documents:write', 'tags:write']);
  const saved = await callPlugin(url, cookie, 'PATCH', `${kept.ai}/settings`, {
    settings: { provider: 'other', address: aiAddress, model: 'llama3.2', apiKey: kept.apiKey },
  });
  expect(saved.status).toBe(200);

  const scan = await stack.upload([
    filePart(kept.scan.fileName, await scanPicture('bristol'), 'image/png'),
  ]);
  expect(scan.status).toBe(201);
  const { letter } = kept;
  const sent = await stack.upload([
    filePart(letter.fileName, Buffer.from(letter.versions[0]), 'text/plain'),
  ]);
  expect(sent.status).toBe(201);
  const letterId = String(sent.body.id);
  const second = await stack.addVersion(letterId, [
    filePart(letter.fileName, Buffer.from(letter.versions[1]), 'text/plain'),
  ]);
  expect(second.status).toBe(201);
  const tag = await change<{ id: string }>(url, cookie, 'POST', '/api/v1/tags', {
    name: letter.tags[0],
  });
  await change(url, cookie, 'PUT', `/api/v1/documents/${letterId}/tags/${tag.id}`);
  const values = valueCalls(stack);
  const fieldId = await values.addField(letter.field.name, 'text');
  expect((await values.set(letterId, fieldId, letter.field.value)).status).toBe(200);

  // Every plugin's work done, so the backup holds it: OCR's words, AI's suggestions on each
  // document's newest version, Auto-tag's records, and the thumbnails.
  const ids = [String(scan.body.id), letterId];
  await waitUntil(async () => {
    const runs = await stack.sql(
      `select document_id::text as id, version_number from plugin_release_ai.ai_runs where state = 'done'`,
    );
    expect(runs).toEqual(
      expect.arrayContaining([
        { id: ids[0], version_number: 1 },
        { id: letterId, version_number: 2 },
      ]),
    );
    const records = await stack.sql(
      `select distinct document_id::text as id from plugin_release_auto_tag.tagged_documents`,
    );
    expect(records.map(({ id }) => id).sort()).toEqual([...ids].sort());
    for (const id of ids) {
      const document = await read<{ thumbnailPending: boolean }>(
        url,
        cookie,
        `/api/v1/documents/${id}`,
      );
      expect(document.thumbnailPending).toBe(false);
    }
  });

  const shelf = TestPluginsFolder.make();
  await shelf.addHello();
  const setup = backupSetup(stack.databaseUrl, stack.storageFolder, {
    ...stack.commandEnv,
    PLUGINS_PATH: shelf.path,
  });
  putFile(setup.ocrLanguagesFolder, 'kept.traineddata', 'A stand-in OCR language file.\n');
  const made = await paperstack(['backup'], setup.env);
  expect(made.err).toEqual([]);
  expect(made.code).toBe(0);
  const [name] = backupsIn(setup.backupsFolder);
  return join(setup.backupsFolder, name ?? '');
}

/** A document as the checks below read it. */
interface Document {
  id: string;
  title: string;
  versionNumber: number;
  tags: { name: string }[];
  values: { fieldId: string; value?: unknown }[];
}

/** A version as `GET /documents/{id}/versions` lists it. */
interface Version {
  number: number;
  sha256: string;
}

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/**
 * Checks that the install at `url` on the database at `databaseUrl`, restored from a kept backup
 * of the tiny install (or one made now), holds all of it.
 */
export async function expectReleaseContents(url: string, databaseUrl: string): Promise<void> {
  const cookie = await signInAs(url, kept.owner.email, kept.owner.password);
  const listed = await read<{ items: { id: string; title: string }[] }>(
    url,
    cookie,
    '/api/v1/documents',
  );
  expect(listed.items.map(({ title }) => title).sort()).toEqual([
    kept.scan.title,
    kept.letter.title,
  ]);
  const idOf = (title: string) => listed.items.find((item) => item.title === title)?.id ?? '';
  const scan = await read<Document>(url, cookie, `/api/v1/documents/${idOf(kept.scan.title)}`);
  const letter = await read<Document>(url, cookie, `/api/v1/documents/${idOf(kept.letter.title)}`);

  // Each version's file comes back whole, the letter's two as they were sent.
  const filesOf = async (document: Document) => {
    const { items } = await read<{ items: Version[] }>(
      url,
      cookie,
      `/api/v1/documents/${document.id}/versions`,
    );
    return Promise.all(
      items
        .sort((a, b) => a.number - b.number)
        .map(async ({ number, sha256: listedSha }) => {
          const response = await fetch(
            `${url}/api/v1/documents/${document.id}/versions/${String(number)}/download`,
            { headers: { cookie } },
          );
          expect(response.status).toBe(200);
          const bytes = Buffer.from(await response.arrayBuffer());
          expect(sha256(bytes)).toBe(listedSha);
          return bytes.toString('utf8');
        }),
    );
  };
  expect(letter.versionNumber).toBe(2);
  expect(await filesOf(letter)).toEqual(kept.letter.versions);
  expect(await filesOf(scan)).toHaveLength(1);

  // Tags, a field value, and the words OCR read in the scan.
  expect(letter.tags.map(({ name }) => name).sort()).toEqual([...kept.letter.tags]);
  expect(scan.tags.map(({ name }) => name)).toEqual([kept.scan.tag]);
  const fields = await read<{ items: { id: string; name: string }[] }>(
    url,
    cookie,
    '/api/v1/fields',
  );
  const field = fields.items.find(({ name }) => name === kept.letter.field.name);
  expect(letter.values).toContainEqual({ fieldId: field?.id, value: kept.letter.field.value });
  const text = await read<{ pluginTexts: { plugin: string; text: string }[] }>(
    url,
    cookie,
    `/api/v1/documents/${scan.id}/versions/1/text`,
  );
  expect(
    text.pluginTexts.some(
      ({ plugin, text: words }) => plugin === 'ocr' && words.includes(kept.scan.word),
    ),
  ).toBe(true);

  // What the api never shows: AI's suggestions and Auto-tag's records in their plugin data, and
  // AI's API key still unlocking under the install's secrets key.
  const sql = (statement: string, values?: unknown[]) =>
    queryTestDatabase(databaseUrl, statement, values);
  expect(
    await sql(
      `select kind, value from plugin_release_ai.ai_suggestions
       where document_id = $1 and kind in ('title', 'description') order by kind`,
      [scan.id],
    ),
  ).toEqual([
    { kind: 'description', value: kept.aiAnswer.description },
    { kind: 'title', value: kept.aiAnswer.title },
  ]);
  expect(
    await sql(
      `select distinct document_id::text as id, tag_name
       from plugin_release_auto_tag.tagged_documents order by tag_name`,
    ),
  ).toEqual([
    { id: scan.id, tag_name: kept.scan.tag },
    { id: letter.id, tag_name: kept.letter.tags[1] },
  ]);
  const [secret] = await sql(
    `select p.organization_id::text as "organizationId", s.value from plugin_secrets s
     join installed_plugins p on p.id = s.installed_plugin_id
     where p.name = $1 and s.key = 'apiKey'`,
    [kept.ai],
  );
  const secrets = new Secrets({ current: new SecretsKey(testSecretsKey), previous: [] });
  expect(
    secrets.unlock(String(secret?.value), {
      organizationId: String(secret?.organizationId),
      plugin: kept.ai,
      key: 'apiKey',
    }),
  ).toBe(kept.apiKey);
}
