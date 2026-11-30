// "File PDFs into a folder" in `pnpm smoke` (scripts/smoke.ts), on the built images, with the built
// example in the smoke stack's plugins folder (scripts/smoke-plugins.ts). It needs Auto-tag by file
// type >=1.0.0. Before the restart, while the older Auto-tag 0.9.0 is on, the owner installs it
// and turning it on through the api is refused `409 plugin_needs_plugins`, naming Auto-tag
// >=1.0.0 with "0.9.0 is here". After the restart, with Auto-tag 1.0.0 on (its PDF tag renamed
// "Scans", scripts/smoke-plugin-settings.ts), its own tag setting is set to Scans and it turns on;
// a fresh PDF lands in the "PDFs" folder with nobody clicking; then it is turned off and
// uninstalled, so Auto-tag can be turned off afterwards with no warning.
import { olderAutoTagVersion } from '@paperstack/config/older-plugin';
import { realPdf } from '@paperstack/config/test-files';
import { uploadOnce as upload } from './smoke-file-texts.ts';
import { expectEqual, get, patch, post, remove, step } from './smoke-http.ts';

/** The plugin's address in the api. */
const pdfFolder = '/api/v1/plugins/pdf-folder';

/** How long Auto-tag may take to tag an upload and the plugin to file it. */
const filingSeconds = 90;

/** The owner (`cookie`) turns the plugin on, approving its two scopes; answers the api's reply. */
const turnOn = (cookie: string) =>
  post(`${pdfFolder}/enable`, { approvedScopes: ['documents:write', 'folders:write'] }, cookie);

/**
 * Before the restart, with the older Auto-tag on: the owner (`cookie`) installs the plugin, and
 * turning it on is refused, naming Auto-tag >=1.0.0 and the version that is here.
 */
export async function pdfFolderNeedsNewerAutoTag(cookie: string): Promise<void> {
  // Each sent once: trying again would be refused as done already.
  await step(
    `POST ${pdfFolder}/install installs File PDFs into a folder, still off`,
    async () => {
      const installed = await post(`${pdfFolder}/install`, {}, cookie);
      expectEqual(installed.status, 200, `POST ${pdfFolder}/install status`);
      const { state, unmetNeeds } = JSON.parse(installed.body) as {
        state: string;
        unmetNeeds: { name: string; problem: string }[];
      };
      expectEqual(
        { state, unmetNeeds: unmetNeeds.map(({ name, problem }) => ({ name, problem })) },
        { state: 'installed', unmetNeeds: [{ name: 'auto-tag', problem: 'wrong_version' }] },
        'installed plugin',
      );
    },
    0,
  );
  await step(
    `POST ${pdfFolder}/enable is refused 409 plugin_needs_plugins: Auto-tag ${olderAutoTagVersion} is here`,
    async () => {
      const refused = await turnOn(cookie);
      expectEqual(refused.status, 409, `POST ${pdfFolder}/enable status`);
      const { code, detail, needs } = JSON.parse(refused.body) as {
        code: string;
        detail: string;
        needs: unknown[];
      };
      expectEqual(
        { code, detail, needs },
        {
          code: 'plugin_needs_plugins',
          detail: `File PDFs into a folder can’t be turned on until it has Auto-tag by file type >=1.0.0 (${olderAutoTagVersion} is here).`,
          needs: [
            {
              name: 'auto-tag',
              displayName: 'Auto-tag by file type',
              range: '>=1.0.0',
              problem: 'wrong_version',
              version: olderAutoTagVersion,
              why: `${olderAutoTagVersion} is here`,
            },
          ],
        },
        'refusal',
      );
    },
    0,
  );
}

/** The name of the folder document `documentId` is in, `null` at the top. */
async function folderNameOf(cookie: string, documentId: string): Promise<string | null> {
  const answer = await get(`/api/v1/documents/${documentId}`, cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/documents/{id} status');
  return (JSON.parse(answer.body) as { folder: { name: string } | null }).folder?.name ?? null;
}

/**
 * After the restart, with Auto-tag 1.0.0 on and its PDF tag named Scans: the owner (`cookie`) sets
 * the plugin's tag to Scans and turns it on; a fresh PDF lands in "PDFs"; then it is turned off
 * and uninstalled.
 */
export async function pdfFolderFilesPdfs(cookie: string): Promise<void> {
  await step(
    `PATCH ${pdfFolder}/settings sets its tag to Scans, as Auto-tag names PDFs`,
    async () => {
      const saved = await patch(
        `${pdfFolder}/settings`,
        { settings: { tagName: 'Scans' } },
        cookie,
      );
      expectEqual(saved.status, 200, `PATCH ${pdfFolder}/settings status`);
    },
  );
  await step(
    `POST ${pdfFolder}/enable turns File PDFs into a folder on, now Auto-tag 1.0.0 is here`,
    async () => {
      const enabled = await turnOn(cookie);
      expectEqual(enabled.status, 200, `POST ${pdfFolder}/enable status`);
      const { state, unmetNeeds } = JSON.parse(enabled.body) as {
        state: string;
        unmetNeeds: unknown[];
      };
      expectEqual({ state, unmetNeeds }, { state: 'enabled', unmetNeeds: [] }, 'plugin');
    },
    0,
  );
  const pdf = await upload(cookie, { name: 'smoke-pdf-folder.pdf', bytes: realPdf(2048) });
  await step(
    'the fresh PDF lands in the PDFs folder, with nobody clicking',
    async () => {
      expectEqual(await folderNameOf(cookie, pdf), 'PDFs', 'folder of the PDF');
    },
    filingSeconds,
  );
  await step(
    `POST ${pdfFolder}/disable, then DELETE ${pdfFolder}, turn it off and uninstall it`,
    async () => {
      const disabled = await post(`${pdfFolder}/disable`, {}, cookie);
      expectEqual(disabled.status, 200, `POST ${pdfFolder}/disable status`);
      const uninstalled = await remove(pdfFolder, cookie);
      expectEqual(uninstalled.status, 204, `DELETE ${pdfFolder} status`);
      const { state } = JSON.parse((await get(pdfFolder, cookie)).body) as { state: string };
      expectEqual(state, 'available', 'state');
    },
    0,
  );
}
