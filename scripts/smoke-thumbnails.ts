// Thumbnails in `pnpm smoke` (scripts/smoke.ts), on the built images: the worker and Valkey are
// healthy, and a real PNG, a real PDF and a text file uploaded through the web port each get a WebP
// from their thumbnail address (so sharp, Poppler and the font are in the api image), their upload
// events delivered to both listeners. After the api and the worker restart, those events still show
// delivered and a fresh upload still gets one. With the worker stopped an upload succeeds and waits
// (`thumbnailPending`, its event waiting), and is not found by its text, until the worker is back
// (its event then delivered, scripts/smoke-events.ts); with
// Valkey stopped uploads succeed, and the worker's start-up catch-ups fill in a picture and a text
// once Valkey and the worker are back.
import { setTimeout as sleep } from 'node:timers/promises';
import { sidewaysJpg, textFile, transparentPng, twoPagePdf } from '@paperstack/config/test-files';
import { compose, composeOutput, waitSeconds } from './smoke-compose.ts';
import { uploadEventIsDelivered, uploadEventIsWaiting } from './smoke-events.ts';
import { expectEqual, get, step, webUrl } from './smoke-http.ts';
import {
  isFoundByText,
  isNotFoundByText,
  type Sample,
  uploadOnce as upload,
} from './smoke-file-texts.ts';

/** How long a thumbnail may take to appear: the worker's first jobs include the Poppler start. */
const thumbnailSeconds = 60;

/** The samples pictured before the api restart, by name, with their document ids once uploaded. */
export type Pictured = Map<string, string>;

/** Fails unless every one of `services` is running and healthy, as `docker compose ps` reports. */
async function areHealthy(...services: string[]): Promise<void> {
  const output = await composeOutput('ps', '--format', 'json', ...services);
  // One JSON object per line (older compose printed one array).
  const rows = output
    .trim()
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => JSON.parse(line) as unknown) as { Service: string; Health: string }[];
  expectEqual(
    Object.fromEntries(rows.map(({ Service, Health }) => [Service, Health])),
    Object.fromEntries(services.map((service) => [service, 'healthy'])),
    'service health',
  );
}

/** What the document answer says about the current version's thumbnail. */
async function thumbnailState(
  cookie: string,
  documentId: string,
): Promise<{ thumbnailUrl: string | null; thumbnailPending: boolean }> {
  const answer = await get(`/api/v1/documents/${documentId}`, cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/documents/{id} status');
  const { thumbnailUrl, thumbnailPending } = JSON.parse(answer.body) as {
    thumbnailUrl: string | null;
    thumbnailPending: boolean;
  };
  return { thumbnailUrl, thumbnailPending };
}

/**
 * Fails unless the document's answer names a thumbnail that its address serves as a WebP, shown in
 * place and cached for good.
 */
async function servesWebp(cookie: string, documentId: string): Promise<void> {
  const state = await thumbnailState(cookie, documentId);
  expectEqual(
    { ...state, thumbnailUrl: state.thumbnailUrl === null ? null : 'set' },
    { thumbnailUrl: 'set', thumbnailPending: false },
    'thumbnail state',
  );
  const response = await fetch(`${webUrl}${state.thumbnailUrl ?? ''}`, {
    headers: { cookie },
    signal: AbortSignal.timeout(5000),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  expectEqual(
    {
      status: response.status,
      contentType: response.headers.get('content-type'),
      contentDisposition: response.headers.get('content-disposition'),
      cacheControl: response.headers.get('cache-control'),
      riff: bytes.subarray(0, 4).toString('latin1'),
      webp: bytes.subarray(8, 12).toString('latin1'),
    },
    {
      status: 200,
      contentType: 'image/webp',
      contentDisposition: 'inline',
      cacheControl: 'private, max-age=31536000, immutable',
      riff: 'RIFF',
      webp: 'WEBP',
    },
    'GET thumbnail',
  );
}

/** Waits until the document's thumbnail is served as a WebP. */
function getsThumbnail(cookie: string, documentId: string, what: string): Promise<void> {
  return step(
    `${what} gets a WebP from its thumbnail address`,
    () => servesWebp(cookie, documentId),
    thumbnailSeconds,
  );
}

/** Fails unless the document's thumbnail is still waiting to be made. */
async function isPending(cookie: string, documentId: string): Promise<void> {
  expectEqual(
    await thumbnailState(cookie, documentId),
    { thumbnailUrl: null, thumbnailPending: true },
    'thumbnail state',
  );
}

/**
 * Before the api restart: the worker and Valkey are healthy, and a real PNG, a real 2-page PDF and
 * a text file each get a WebP thumbnail.
 */
export async function thumbnailsAreMade(cookie: string): Promise<Pictured> {
  await step('docker compose ps shows the worker and Valkey healthy', () =>
    areHealthy('valkey', 'worker'),
  );
  const samples: Sample[] = [
    { name: 'smoke-picture.png', bytes: await transparentPng() },
    { name: 'smoke-two-pages.pdf', bytes: twoPagePdf() },
    { name: 'smoke-notes.txt', bytes: textFile('txt') },
  ];
  const pictured: Pictured = new Map();
  for (const sample of samples) pictured.set(sample.name, await upload(cookie, sample));
  for (const [name, documentId] of pictured) {
    await getsThumbnail(cookie, documentId, name);
    await uploadEventIsDelivered(cookie, documentId, name);
  }
  return pictured;
}

/**
 * After the api and the worker restart: they are healthy again, the earlier thumbnails are still
 * served and their upload events still show delivered, and a fresh upload still gets one.
 */
export async function thumbnailsAfterRestart(cookie: string, pictured: Pictured): Promise<void> {
  await step(
    'docker compose ps shows the worker healthy after it restarts',
    () => areHealthy('valkey', 'worker'),
    waitSeconds,
  );
  for (const [name, documentId] of pictured) {
    await step(`${name} still gets its WebP after the restart`, () =>
      servesWebp(cookie, documentId),
    );
    await uploadEventIsDelivered(cookie, documentId, `${name} after the restart`, 10);
  }
  const fresh = await upload(cookie, { name: 'smoke-table.csv', bytes: textFile('csv') });
  await getsThumbnail(cookie, fresh, 'a CSV uploaded after the api and worker restart');
}

/** Starts `services` again (already built) and waits until they are healthy. */
function startAgain(...services: string[]): Promise<void> {
  return compose('up', '--no-build', '--wait', '--wait-timeout', String(waitSeconds), ...services);
}

/**
 * Outages, for both background jobs (thumbnails and file texts): with the worker stopped an upload
 * succeeds, waits for its thumbnail and is not found by its text until the worker is back; with
 * Valkey (and the worker) stopped uploads succeed, and the worker's start-up catch-ups fill in a
 * picture and a text once both are back, even when the worker starts before Valkey.
 */
export async function backgroundJobsSurviveOutages(cookie: string): Promise<void> {
  console.log('\nThe worker stops');
  await compose('stop', 'worker');
  const waiting = await upload(cookie, { name: 'smoke-meeting.md', bytes: textFile('md') });
  await step('the upload made while the worker is stopped shows thumbnailPending', () =>
    isPending(cookie, waiting),
  );
  await uploadEventIsWaiting(cookie, waiting, 'the upload made while the worker is stopped');
  await isNotFoundByText(cookie, waiting, 'budget', 'the upload made while the worker is stopped');
  await startAgain('worker');
  await uploadEventIsDelivered(cookie, waiting, 'the upload made while the worker was stopped');
  await getsThumbnail(cookie, waiting, 'the upload made while the worker was stopped');
  await isFoundByText(cookie, waiting, 'budget', 'the upload made while the worker was stopped');

  console.log('\nValkey and the worker stop');
  await compose('stop', 'worker', 'valkey');
  const missed = await upload(cookie, { name: 'smoke-photo.jpg', bytes: await sidewaysJpg() });
  await step('the upload made while Valkey is stopped shows thumbnailPending', () =>
    isPending(cookie, missed),
  );
  const missedText = await upload(cookie, { name: 'smoke-list.txt', bytes: textFile('txt') });
  await isNotFoundByText(cookie, missedText, 'plumber', 'the TXT uploaded while Valkey is stopped');
  // The worker comes back first and finds no queue server, as when Valkey is slow to start; its
  // start-up catch-ups wait for Valkey rather than giving up until their next run 15 minutes later.
  await compose('up', '--no-build', '--no-deps', '--detach', 'worker');
  await sleep(10_000);
  await startAgain('valkey', 'worker');
  await getsThumbnail(cookie, missed, "the upload Valkey missed, queued by the worker's catch-up,");
  await isFoundByText(
    cookie,
    missedText,
    'plumber',
    "the TXT Valkey missed, queued by the worker's text catch-up,",
  );
}
