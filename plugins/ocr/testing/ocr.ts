// OCR's own test helpers on the SDK's test environment: start it, upload images, and read back
// what search finds and what OCR handed in. The images come from the repo's shared test files; the
// programs are the real `tesseract` and `vipsthumbnail`, never a stand-in.
import { readFileSync } from 'node:fs';

import type { PluginJobCode, PluginCallCode } from '@octabyte-io/paperstack-plugin-sdk';
import {
  createTestEnvironment,
  type TestEnvironment,
  type TestSettings,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { and, asc, eq } from 'drizzle-orm';

import { pageTexts } from '../src/data/page-texts.js';
import ocr from '../src/index.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')) as {
  scopes: string[];
};

/** Real OCR takes a second or so an image, longer on a busy computer. */
export const slow = { timeout: 60_000 };

/**
 * OCR installed in a fresh organization, with `scopes` approved and `settings` saved: on, unless
 * `enabled` is false. `readText`, when given, wraps the "Read text" job's code, so a test can act
 * around it (stand in for pages read before, or a restart in the middle of a try);
 * `readDocuments` wraps the "Read documents" job's code the same way (such as to act between its
 * items); `runOcr` wraps the `run-ocr` call's code the same way (such as to stand in for a full job
 * queue).
 */
export const startOcr = ({
  scopes = manifest.scopes,
  enabled = true,
  settings,
  readText,
  readDocuments,
  runOcr: wrapRunOcr,
}: {
  scopes?: string[];
  enabled?: boolean;
  settings?: TestSettings;
  readText?: (steps: PluginJobCode) => PluginJobCode;
  readDocuments?: (steps: PluginJobCode) => PluginJobCode;
  runOcr?: (call: PluginCallCode) => PluginCallCode;
} = {}) =>
  createTestEnvironment({
    plugin: {
      ...ocr,
      jobs: {
        ...ocr.jobs,
        ...(readText ? { 'read-text': readText(ocr.jobs['read-text']) } : {}),
        ...(readDocuments ? { 'read-documents': readDocuments(ocr.jobs['read-documents']) } : {}),
      },
      calls: wrapRunOcr ? { ...ocr.calls, 'run-ocr': wrapRunOcr(ocr.calls['run-ocr']) } : ocr.calls,
    },
    manifest: { ...manifest, scopes },
    enabled,
    ...(settings === undefined ? {} : { settings }),
  });

/** The words OCR keeps for each page of version `number` of document `id`, page 1 first. */
export const pagesOf = (ps: TestEnvironment, id: string, number = 1) =>
  ps.db
    .select({ page: pageTexts.page, text: pageTexts.text })
    .from(pageTexts)
    .where(and(eq(pageTexts.documentId, id), eq(pageTexts.versionNumber, number)))
    .orderBy(asc(pageTexts.page));

/** Uploads `bytes` as file `name` of the type PaperStack detected, `type`, and answers its id. */
export async function upload(
  ps: TestEnvironment,
  bytes: Uint8Array,
  name: string,
  type: string,
): Promise<string> {
  const file = new File([new Uint8Array(bytes)], name, { type });
  const { id } = await ps.person.documents.upload({ body: { file } });
  return id;
}

/** The ids of the documents a search for `words` finds. */
export async function found(ps: TestEnvironment, words: string): Promise<string[]> {
  const { items } = await ps.person.search.documents({ query: { q: words } });
  return items.map((item) => item.id);
}

/** The texts plugins handed in for document `id`'s current version, by plugin. */
export async function pluginTextsOf(ps: TestEnvironment, id: string) {
  const { pluginTexts } = await ps.person.documents.getText({ path: { id } });
  return pluginTexts;
}

/** What OCR's `status` call answers on document `id`, asked by `as` (the Owner when left out). */
export const statusOf = (
  ps: TestEnvironment,
  id: string,
  as: TestEnvironment['person'] = ps.person,
) => ps.plugin.call('status', { documentId: id, as });

/** What OCR's `run-ocr` call ("Run OCR") answers on document `id`, asked by `as` (the Owner when left out). */
export const runOcr = (
  ps: TestEnvironment,
  id: string,
  as: TestEnvironment['person'] = ps.person,
) => ps.plugin.call('run-ocr', { documentId: id, as });

/** The API calls OCR made, as "METHOD path status". */
export const callsOf = (ps: TestEnvironment) =>
  ps.apiCalls.map((call) => `${call.method} ${call.path} ${String(call.status)}`);

/** Waits until OCR has made `times` calls matching `wanted`, checking between other work. */
export async function untilCalled(ps: TestEnvironment, wanted: RegExp, times = 1): Promise<void> {
  while (callsOf(ps).filter((call) => wanted.test(call)).length < times) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}
