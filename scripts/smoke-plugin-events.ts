// Plugin events in `pnpm smoke` (scripts/smoke.ts), on the built images, with the built "Auto-tag by
// file type" example in the smoke stack's plugins folder (scripts/smoke-plugins.ts). Through the web
// port, the owner installs it and turns it on through the api, approving its two scopes; an uploaded
// PDF gets the tag "PDF" with nobody clicking, and the audit log records the tag added by the plugin
// doer (display name, fixed name and version, no IP or token). After the api and the worker restart
// a fresh upload is still tagged; an upload made while the worker is stopped waits, and is tagged
// once the worker is back. Turned off, it hears nothing more: a later upload's event is delivered to
// search text and thumbnail only, and the upload stays untagged once its thumbnail is in.
import { olderAutoTagVersion } from '@paperstack/config/older-plugin';
import { realPdf, solidPng, textFile } from '@paperstack/config/test-files';
import { compose, waitSeconds } from './smoke-compose.ts';
import { uploadEventIsDelivered, uploadEventIsWaiting } from './smoke-events.ts';
import { uploadOnce as upload } from './smoke-file-texts.ts';
import { expectEqual, get, post, step } from './smoke-http.ts';

/** How long the worker may take to hand an upload's event to the plugin and the plugin to tag it. */
const taggingSeconds = 90;

/** The plugin's address in the api. */
const autoTag = '/api/v1/plugins/auto-tag';

/** The names of the tags on document `documentId`. */
async function tagNamesOf(cookie: string, documentId: string): Promise<string[]> {
  const answer = await get(`/api/v1/documents/${documentId}`, cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/documents/{id} status');
  const { tags } = JSON.parse(answer.body) as { tags: { name: string }[] };
  return tags.map(({ name }) => name);
}

/** Waits until Auto-tag has put the tag `tag` (and only it) on document `documentId`. */
export function isAutoTagged(cookie: string, documentId: string, tag: string, what: string) {
  return step(
    `${what} gets the tag ${tag} from Auto-tag, with nobody clicking`,
    async () => {
      expectEqual(await tagNamesOf(cookie, documentId), [tag], 'tags');
    },
    taggingSeconds,
  );
}

/**
 * Turns the installed Auto-tag on (`how`: "on", "back on") as the owner (`cookie`), approving its
 * two scopes. Sent once: trying again would be refused as done already.
 */
export function turnAutoTagOn(cookie: string, how: string): Promise<void> {
  return step(
    `POST ${autoTag}/enable turns Auto-tag ${how}, approving documents:write and tags:write`,
    async () => {
      const approvedScopes = ['documents:write', 'tags:write'];
      const enabled = await post(`${autoTag}/enable`, { approvedScopes }, cookie);
      expectEqual(enabled.status, 200, `POST ${autoTag}/enable status`);
      expectEqual((JSON.parse(enabled.body) as { state: string }).state, 'enabled', 'state');
    },
    0,
  );
}

/**
 * Turns Auto-tag off as the owner (`cookie`), `when` saying when. With the worker stopped the api
 * waits up to 40 seconds for its clean-up hook, so the call gets 90 seconds.
 */
export function turnAutoTagOff(cookie: string, when = ''): Promise<void> {
  return step(
    `POST ${autoTag}/disable turns Auto-tag off${when}`,
    async () => {
      const disabled = await post(`${autoTag}/disable`, {}, cookie, { timeoutMs: 90_000 });
      expectEqual(disabled.status, 200, `POST ${autoTag}/disable status`);
      const { plugin } = JSON.parse(disabled.body) as { plugin: { state: string } };
      expectEqual(plugin.state, 'installed', 'state');
    },
    0,
  );
}

/**
 * Installs Auto-tag and turns it on as the owner (`cookie`), approving its two scopes; an uploaded
 * PDF gets "PDF", and the audit log shows the plugin as the doer of the tag added. Answers the
 * PDF's document id.
 */
export async function autoTagIsTurnedOn(cookie: string): Promise<string> {
  // Each sent once: trying again would be refused as done already.
  await step(
    `POST ${autoTag}/install installs Auto-tag, still off`,
    async () => {
      const installed = await post(`${autoTag}/install`, {}, cookie);
      expectEqual(installed.status, 200, `POST ${autoTag}/install status`);
    },
    0,
  );
  await turnAutoTagOn(cookie, 'on');
  const pdf = await upload(cookie, { name: 'smoke-auto-tag.pdf', bytes: realPdf(3072) });
  await isAutoTagged(cookie, pdf, 'PDF', 'a PDF uploaded while Auto-tag is on');
  await step('the audit log records the tag added with Auto-tag as its doer', async () => {
    const answer = await get(
      `/api/v1/audit-entries?doer=plugin:auto-tag&subject=${pdf}&activity=document.tag_added`,
      cookie,
    );
    expectEqual(answer.status, 200, 'GET /api/v1/audit-entries status');
    const { items } = JSON.parse(answer.body) as {
      items: { doer: unknown; ip: unknown; accessToken: unknown; details: { tag?: unknown } }[];
    };
    expectEqual(
      items.map(({ doer, ip, accessToken }) => ({ doer, ip, accessToken })),
      [
        {
          doer: {
            kind: 'plugin',
            userId: null,
            name: 'Auto-tag by file type',
            email: null,
            pluginName: 'auto-tag',
            pluginVersion: olderAutoTagVersion,
          },
          ip: null,
          accessToken: null,
        },
      ],
      'entries by Auto-tag',
    );
  });
  return pdf;
}

/**
 * After the api and the worker restart: a fresh upload is still tagged; one made while the worker
 * is stopped waits and is tagged once it is back. Then the owner turns Auto-tag off, and a later
 * upload's event reaches search text and thumbnail only, leaving it untagged. Answers the id of
 * the fresh upload (a PNG).
 */
export async function autoTagOutlivesRestartUntilOff(cookie: string): Promise<string> {
  const png = await upload(cookie, {
    name: 'smoke-auto-tag.png',
    bytes: await solidPng(64, 64, '#00ff00'),
  });
  await isAutoTagged(cookie, png, 'Image', 'a PNG uploaded after the api and worker restart');

  console.log('\nThe worker stops, with Auto-tag on');
  await compose('stop', 'worker');
  const missed = await upload(cookie, { name: 'smoke-auto-tag-notes.txt', bytes: textFile('txt') });
  await uploadEventIsWaiting(cookie, missed, 'a text file uploaded while the worker is stopped');
  await step('the text file uploaded while the worker is stopped has no tag yet', async () => {
    expectEqual(await tagNamesOf(cookie, missed), [], 'tags');
  });
  await compose('up', '--no-build', '--wait', '--wait-timeout', String(waitSeconds), 'worker');
  await isAutoTagged(cookie, missed, 'Text', 'the text file uploaded while the worker was stopped');

  await turnAutoTagOff(cookie);
  const untagged = await upload(cookie, { name: 'smoke-auto-tag-off.md', bytes: textFile('md') });
  // Delivered to search text and thumbnail only: no mark for the plugin, which is off.
  await uploadEventIsDelivered(cookie, untagged, 'a Markdown file uploaded with Auto-tag off');
  await step(
    'the Markdown file uploaded with Auto-tag off has its thumbnail and no tag',
    async () => {
      const answer = await get(`/api/v1/documents/${untagged}`, cookie);
      const { thumbnailUrl, tags } = JSON.parse(answer.body) as {
        thumbnailUrl: string | null;
        tags: unknown[];
      };
      expectEqual(
        { thumbnail: thumbnailUrl !== null, tags },
        { thumbnail: true, tags: [] },
        'state',
      );
    },
  );
  return png;
}
