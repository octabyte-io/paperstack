// OCR in `pnpm smoke` (scripts/smoke.ts), on the built images (ADR 0118). Before the restart: in the
// worker, `tesseract --list-langs` shows the five built-in languages (ADR 0117) and
// `vipsthumbnail --vips-version` runs, and so do Poppler's `pdftoppm -v`, `pdftotext -v` and
// `pdfinfo -v` and `vips --version`; the api image's built-in plugins place holds OCR alone (no
// example plugin), and the mounted plugins folder holds no OCR, yet OCR is listed available, not installed and official; the owner installs it and
// turns it on through the api, and an uploaded `receipt.jpg` is found by "Starbucks", a word only
// in its picture. The step also prints what OCR costs the api image. After the restart, the
// receipt is still found, and OCR is turned off again so no later upload is read. Once the receipt
// is read, its "OCR" section: `plugin-ui` lists it with the address of the UI file built into the
// api image, the `status` call answers Done, a Member's `run-ocr` reads it again back to Done, and a
// Viewer's is refused with 403, changing nothing. Then Ali's scans: the scanned Contract-scan.pdf is
// found by "Harrowgate" (on page 4) and the fax Order.tiff by "4471" (on page 2); after version 2
// of the contract "Glasgow" finds it and "Bristol" no longer does, and all of that still holds after
// the restart. Then the OCR languages folder (ADR 0117): it is
// mounted read-only in the worker (writable in the api, for backup and restore); with Polish ticked and no file for it, the German letter
// `brief.jpg` fails as language_missing naming Polish ("Polish isn't installed on this server");
// the image's own German file copied into the folder as `pol.traineddata` (offline: it proves the
// folder wiring, not Polish reading) and the worker restarted, the "Languages on this server" box
// shows "Polish · Added" (before, it warned Polish isn't installed), "Run OCR again" reads it and
// it is found by "Größe"; Languages is then reset to English.
import { chmod } from 'node:fs/promises';
import { join } from 'node:path';
import {
  contractScanPdf,
  germanLetterJpg,
  orderTiff,
  receiptPicture,
} from '@paperstack/config/test-files';
import {
  compose,
  composeOutput,
  envSettings,
  inApi,
  rootDir,
  runChecked,
} from './smoke-compose.ts';
import { isFoundByText, searchLists, uploadOnce } from './smoke-file-texts.ts';
import { expectEqual, get, patch, post, sha256, signIn, step, webUrl } from './smoke-http.ts';
import { smokeMember } from './smoke-plugin-points.ts';
import { addVersion } from './smoke-versions.ts';

/** How long reading the receipt may take: the worker starts OCR's process, then Tesseract. */
const readingSeconds = 120;

/** How long reading a scan of several pages may take: one Tesseract run per page. */
const scanReadingSeconds = 300;

/** Runs a shell command in the worker container and returns what it printed (both streams), trimmed. */
async function inWorker(command: string): Promise<string> {
  return (await composeOutput('exec', '-T', 'worker', 'sh', '-c', `${command} 2>&1`)).trim();
}

interface ListedOcr {
  state: string;
  official: string;
  installed: unknown;
}

/** OCR as `GET /api/v1/plugins/ocr` answers it. */
async function ocr(cookie: string): Promise<ListedOcr> {
  const answer = await get('/api/v1/plugins/ocr', cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/plugins/ocr status');
  return JSON.parse(answer.body) as ListedOcr;
}

/** Megabytes, to one decimal place, of `bytes`. */
const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

/**
 * Prints what OCR adds to the api image: the layer of its programs (Tesseract with English and
 * vips-tools) and the layer of the built-in plugins place, against the whole image.
 */
async function reportImageCost(): Promise<void> {
  const image = (await composeOutput('config', '--images'))
    .split('\n')
    .find((name) => name.includes('/paperstack-api:'));
  if (image === undefined) throw new Error('compose.yaml names no paperstack-api image');
  const docker = (...args: string[]) => runChecked('docker', args, { cwd: rootDir });
  const layers = (
    await docker(
      'history',
      '--no-trunc',
      '--human=false',
      '--format',
      '{{.Size}}\t{{.CreatedBy}}',
      image,
    )
  )
    .split('\n')
    .map((line) => {
      const [size = '0', ...createdBy] = line.split('\t');
      return { bytes: Number(size), createdBy: createdBy.join('\t') };
    });
  const layerOf = (what: string, test: (createdBy: string) => boolean) => {
    const layer = layers.find(({ createdBy }) => test(createdBy));
    if (layer === undefined) throw new Error(`The api image has no layer for ${what}`);
    return layer.bytes;
  };
  const programs = layerOf('OCR’s programs', (by) =>
    by.includes('apk add --no-cache tesseract-ocr'),
  );
  const plugin = layerOf('the built-in plugins', (by) => by.includes('/app/built-in-plugins'));
  const whole = Number(await docker('image', 'inspect', '--format', '{{.Size}}', image));
  console.log(
    `OCR costs the api image ${megabytes(programs + plugin)}: ${megabytes(programs)} for Tesseract with English and vips-tools, ${megabytes(plugin)} for the plugin, of ${megabytes(whole)} in all`,
  );
}

/**
 * OCR's status of a document, as its `status` call answers it (the fields checked here). A copy, as
 * the smoke run checks the built stack from outside and imports no plugin source.
 */
interface OcrStatus {
  status: string;
  reason: string | null;
  missingLanguages: string[];
  at: string | null;
  finishedAt: string | null;
  hasText: boolean;
}

/** Runs OCR's call `call` on document `documentId` as `cookie`: its status code and body. */
async function ocrCall(
  cookie: string,
  call: 'status' | 'run-ocr',
  documentId: string,
): Promise<{ status: number; body: { answer?: OcrStatus; code?: string } }> {
  const answer = await post(`/api/v1/plugin-calls/ocr/${call}`, { documentId }, cookie);
  return {
    status: answer.status,
    body: JSON.parse(answer.body) as { answer?: OcrStatus; code?: string },
  };
}

/** The OCR status of document `documentId`, as `cookie` asks the `status` call for it. */
async function ocrStatus(cookie: string, documentId: string): Promise<OcrStatus> {
  const { status, body } = await ocrCall(cookie, 'status', documentId);
  expectEqual(status, 200, 'POST /api/v1/plugin-calls/ocr/status status');
  if (body.answer === undefined) throw new Error('The status call answered nothing');
  return body.answer;
}

/** Fails unless `plugin-ui` lists OCR's "OCR" section, its UI file being the api image's own. */
async function ocrSectionIsListed(cookie: string): Promise<void> {
  const listed = await get('/api/v1/plugin-ui', cookie);
  expectEqual(listed.status, 200, 'GET /api/v1/plugin-ui status');
  const ocrUI = (
    JSON.parse(listed.body) as {
      plugins: {
        name: string;
        file: string | null;
        sections: { key: string; title: string; call: string; kind: string }[];
      }[];
    }
  ).plugins.find(({ name }) => name === 'ocr');
  expectEqual(
    (ocrUI?.sections ?? []).map(({ key, title, call, kind }) => ({ key, title, call, kind })),
    [{ key: 'ocr', title: 'OCR', call: 'status', kind: 'read' }],
    'OCR’s sections',
  );
  const file = ocrUI?.file ?? '';
  if (!/^\/api\/v1\/plugins\/ocr\/ui\/[0-9a-f]+\.js$/u.test(file)) {
    throw new Error(`OCR’s UI file address: got ${JSON.stringify(file)}`);
  }
  const served = await fetch(webUrl + file, {
    headers: { cookie },
    signal: AbortSignal.timeout(30_000),
  });
  const builtIn = (await inApi('sha256sum /app/built-in-plugins/ocr/dist/ui.js')).split(' ')[0];
  expectEqual(
    {
      status: served.status,
      type: served.headers.get('content-type'),
      sha256: sha256(Buffer.from(await served.arrayBuffer())),
    },
    { status: 200, type: 'text/javascript; charset=utf-8', sha256: builtIn },
    'served OCR UI file',
  );
}

/**
 * The receipt's "OCR" section, once it is read: listed in `plugin-ui` for the owner (`cookie`), its
 * `status` Done; the Member reads it again to Done; the Viewer (`viewerCookie`) is refused with 403.
 */
async function ocrSectionWorks(cookie: string, viewerCookie: string, receipt: string) {
  await step(
    'GET /api/v1/plugin-ui lists OCR’s "OCR" section, its UI file the one built into the api image',
    () => ocrSectionIsListed(cookie),
  );
  let read: OcrStatus | undefined;
  await step(
    'the status call answers Done, with words, for the read receipt',
    async () => {
      read = await ocrStatus(cookie, receipt);
      expectEqual(
        { status: read.status, hasText: read.hasText },
        { status: 'done', hasText: true },
        'status',
      );
    },
    readingSeconds,
  );
  const memberCookie = await signIn(smokeMember.email, smokeMember.password);
  await step(
    'POST /api/v1/plugin-calls/ocr/run-ocr from a Member asks for the receipt to be read again',
    async () => {
      const ran = await ocrCall(memberCookie, 'run-ocr', receipt);
      expectEqual(
        {
          status: ran.status,
          waiting: ran.body.answer?.status === 'waiting' || ran.body.answer?.status === 'reading',
        },
        { status: 200, waiting: true },
        'run-ocr',
      );
    },
    0,
  );
  let again: OcrStatus | undefined;
  await step(
    'the Member’s read of the receipt returns to Done',
    async () => {
      again = await ocrStatus(memberCookie, receipt);
      expectEqual(
        { status: again.status, newer: (again.finishedAt ?? '') > (read?.finishedAt ?? '') },
        { status: 'done', newer: true },
        'status after run-ocr',
      );
    },
    readingSeconds,
  );
  await step('run-ocr from a Viewer gets 403 not_allowed, changing nothing', async () => {
    const refused = await ocrCall(viewerCookie, 'run-ocr', receipt);
    expectEqual(
      { status: refused.status, code: refused.body.code },
      { status: 403, code: 'not_allowed' },
      'the Viewer’s run-ocr',
    );
    expectEqual(await ocrStatus(cookie, receipt), again, 'status after the refusal');
  });
}

/** The documents OCR read before the restart, checked again after it. */
export interface OcrRead {
  /** receipt.jpg. */
  receipt: string;
  /** Contract-scan.pdf, at version 2. */
  contract: string;
  /** Order.tiff. */
  order: string;
}

/** Fails unless searching `word` (only in an older version) leaves document `documentId` out. */
function isNoLongerFoundByText(
  cookie: string,
  documentId: string,
  word: string,
  what: string,
): Promise<void> {
  return step(`${what} is no longer found by "${word}"`, async () => {
    expectEqual(await searchLists(cookie, word, documentId), false, `found by "${word}"`);
  });
}

/** Fails unless OCR's scans are found as the current version says, `when` ending each step's name. */
async function scansAreFound(cookie: string, read: OcrRead, when: string): Promise<void> {
  await isFoundByText(cookie, read.contract, 'Harrowgate', `Contract-scan.pdf${when}`);
  await isFoundByText(cookie, read.order, '4471', `Order.tiff${when}`);
  await isFoundByText(cookie, read.contract, 'Glasgow', `version 2 of Contract-scan.pdf${when}`);
  await isNoLongerFoundByText(cookie, read.contract, 'Bristol', `Contract-scan.pdf${when}`);
}

/**
 * Ali's scans, as the owner (`cookie`) while OCR is on: Poppler and vips run in the worker, the
 * scanned Contract-scan.pdf is found by "Harrowgate" and the fax Order.tiff by "4471"; once version
 * 2 of the contract is read, "Glasgow" finds it and "Bristol" no longer does.
 */
async function ocrReadsScans(cookie: string): Promise<Omit<OcrRead, 'receipt'>> {
  for (const [program, answers] of [
    ['pdftoppm -v', /^pdftoppm version \d/],
    ['pdftotext -v', /^pdftotext version \d/],
    ['pdfinfo -v', /^pdfinfo version \d/],
    ['vips --version', /^vips-\d/],
  ] as const) {
    await step(`in the worker, ${program} runs`, async () => {
      // Poppler prints its version on standard error, and some builds end `-v` with a failure code.
      const version = await inWorker(`${program} 2>&1 || true`);
      expectEqual(answers.test(version), true, `${program} answered ${version}`);
    });
  }
  const contract = await uploadOnce(cookie, {
    name: 'Contract-scan.pdf',
    bytes: await contractScanPdf(1),
  });
  const order = await uploadOnce(cookie, { name: 'Order.tiff', bytes: await orderTiff() });
  await isFoundByText(cookie, contract, 'Harrowgate', 'Contract-scan.pdf', scanReadingSeconds);
  await isFoundByText(cookie, order, '4471', 'Order.tiff', scanReadingSeconds);
  await isFoundByText(cookie, contract, 'Bristol', 'version 1 of Contract-scan.pdf');
  // Sent once: trying again would add more versions.
  await step(
    'POST /api/v1/documents/{id}/versions adds version 2 of Contract-scan.pdf',
    async () => {
      const second = { name: 'Contract-scan.pdf', bytes: await contractScanPdf(2) };
      expectEqual(await addVersion(cookie, contract, second, ''), 201, 'POST /versions status');
    },
    0,
  );
  await isFoundByText(
    cookie,
    contract,
    'Glasgow',
    'version 2 of Contract-scan.pdf',
    scanReadingSeconds,
  );
  await isNoLongerFoundByText(cookie, contract, 'Bristol', 'Contract-scan.pdf at version 2');
  // Version 2 read to its last page before the restart, so what follows checks what was kept.
  await isFoundByText(
    cookie,
    contract,
    'Harrowgate',
    'version 2 of Contract-scan.pdf',
    scanReadingSeconds,
  );
  return { contract, order };
}

/**
 * Before the restart, as the owner (`cookie`), once every other upload before it is done: OCR's
 * programs and place, OCR installed and turned on, the receipt found by its pictured word, and its
 * "OCR" section (the Viewer being `viewerCookie`); then Ali's scans. Answers the documents read.
 */
export async function ocrReads(cookie: string, viewerCookie: string): Promise<OcrRead> {
  await step(
    'in the worker, tesseract --list-langs shows the five built-in languages',
    async () => {
      const languages = (await inWorker('tesseract --list-langs')).split('\n').slice(1);
      const missing = ['deu', 'eng', 'fra', 'ita', 'spa'].filter(
        (code) => !languages.includes(code),
      );
      expectEqual(missing.join(', '), '', `languages missing from ${JSON.stringify(languages)}`);
    },
  );
  await step('in the worker, vipsthumbnail --vips-version runs', async () => {
    const version = await inWorker('vipsthumbnail --vips-version');
    expectEqual(/^libvips \d/.test(version), true, `vipsthumbnail answered ${version}`);
  });
  await step('the api image carries AI and OCR as its built-in plugins, no example', async () => {
    expectEqual(await inApi('ls /app/built-in-plugins'), 'ai\nocr', 'built-in plugins');
    expectEqual(
      await inApi('ls /var/lib/paperstack/plugins/ocr 2>&1 || true'),
      'ls: /var/lib/paperstack/plugins/ocr: No such file or directory',
      'a mounted OCR',
    );
  });
  await step('the built-in OCR is listed available, not installed, and official', async () => {
    const { state, official, installed } = await ocr(cookie);
    expectEqual(
      { state, official, installed },
      { state: 'available', official: 'yes', installed: null },
      'OCR',
    );
  });
  await step('OCR’s image cost is reported', reportImageCost, 0);
  // Each sent once: trying again would be refused as done already.
  await step(
    'POST /api/v1/plugins/ocr/install installs OCR, still off',
    async () => {
      const installed = await post('/api/v1/plugins/ocr/install', {}, cookie);
      expectEqual(installed.status, 200, 'POST /api/v1/plugins/ocr/install status');
    },
    0,
  );
  await step(
    'POST /api/v1/plugins/ocr/enable turns OCR on, approving documents:write',
    async () => {
      const enabled = await post(
        '/api/v1/plugins/ocr/enable',
        { approvedScopes: ['documents:write'] },
        cookie,
      );
      expectEqual(enabled.status, 200, 'POST /api/v1/plugins/ocr/enable status');
      expectEqual((JSON.parse(enabled.body) as ListedOcr).state, 'enabled', 'state');
    },
    0,
  );
  const receipt = await uploadOnce(cookie, {
    name: 'receipt.jpg',
    bytes: await receiptPicture('jpg'),
  });
  await isFoundByText(cookie, receipt, 'Starbucks', 'receipt.jpg', readingSeconds);
  await ocrSectionWorks(cookie, viewerCookie, receipt);
  const scans = await ocrReadsScans(cookie);
  await ocrReadsAddedLanguage(cookie);
  return { receipt, ...scans };
}

/** Where Tesseract's languages are in the image, and where the OCR languages folder is mounted. */
const languageFolder = '/usr/share/tessdata';
const addedFolder = `${languageFolder}/extra`;

/** A container's mounts, as `docker inspect` answers them. */
interface Mount {
  Source: string;
  Destination: string;
  RW: boolean;
}

/** The mounts of compose service `service`'s running container. */
async function mountsOf(service: string): Promise<Mount[]> {
  const id = (await composeOutput('ps', '-q', service)).trim();
  const answer = await runChecked('docker', ['inspect', '--format', '{{json .Mounts}}', id], {
    cwd: rootDir,
  });
  return JSON.parse(answer) as Mount[];
}

/** What OCR's `languages` settings call answers: the "Languages on this server" box's content. */
interface LanguagesOnServer {
  installed: { code: string; name: string; kind: 'built_in' | 'added' }[];
  unknownFiles: string[];
  missing: { code: string; name: string }[];
}

/** What the "Languages on this server" box shows the owner (`cookie`). */
async function languagesOnServer(cookie: string): Promise<LanguagesOnServer> {
  const shown = await post('/api/v1/plugin-calls/ocr/languages', {}, cookie);
  expectEqual(shown.status, 200, 'POST /api/v1/plugin-calls/ocr/languages status');
  return (JSON.parse(shown.body) as { answer: LanguagesOnServer }).answer;
}

/** How the box tags each installed language's chip. */
const kindWords = { built_in: 'Built in', added: 'Added' } as const;

/** Saves OCR's Languages as `languages`, as the owner (`cookie`). */
async function saveLanguages(cookie: string, languages: string[]): Promise<void> {
  const saved = await patch('/api/v1/plugins/ocr/settings', { settings: { languages } }, cookie);
  expectEqual(saved.status, 200, 'PATCH /api/v1/plugins/ocr/settings status');
}

/**
 * The OCR languages folder, as the owner (`cookie`) while OCR is on: mounted read-only in the worker,
 * writable in the api (only for `paperstack backup` and `restore`, see compose.yaml) and never in web; a
 * ticked language with no file fails a document naming it, and once its file is added and
 * the worker restarted, "Run OCR again" reads the document.
 */
async function ocrReadsAddedLanguage(cookie: string): Promise<void> {
  const folder = envSettings['OCR_LANGUAGES_FOLDER'] ?? '';
  await step(
    'the OCR languages folder is mounted read-only on the worker, writable on the api for backup and restore, and not on web',
    async () => {
      const added = (mounts: Mount[]) =>
        mounts
          .filter(({ Destination }) => Destination === addedFolder)
          .map(({ Source, RW }) => ({ Source, RW }));
      expectEqual(added(await mountsOf('worker')), [{ Source: folder, RW: false }], 'worker');
      expectEqual(added(await mountsOf('api')), [{ Source: folder, RW: true }], 'api');
      const onWeb = (await mountsOf('web')).filter(
        ({ Source, Destination }) => Source === folder || Destination === addedFolder,
      );
      expectEqual(onWeb, [], 'web');
    },
  );
  await step('PATCH /api/v1/plugins/ocr/settings ticks Polish, which has no file', () =>
    saveLanguages(cookie, ['pol']),
  );
  const letter = await uploadOnce(cookie, { name: 'brief.jpg', bytes: await germanLetterJpg() });
  await step(
    'brief.jpg fails as Polish isn’t installed on this server',
    async () => {
      const { status, reason, missingLanguages } = await ocrStatus(cookie, letter);
      expectEqual(
        { status, reason, missingLanguages },
        { status: 'failed', reason: 'language_missing', missingLanguages: ['pol'] },
        'status',
      );
    },
    readingSeconds,
  );
  await step('the Languages on this server box warns that Polish isn’t installed', async () => {
    const { missing } = await languagesOnServer(cookie);
    expectEqual(missing, [{ code: 'pol', name: 'Polish' }], 'ticked languages not installed');
  });
  await step(
    'the image’s own German file is copied into the OCR languages folder as pol.traineddata',
    async () => {
      await composeOutput(
        'cp',
        `worker:${languageFolder}/deu.traineddata`,
        join(folder, 'pol.traineddata'),
      );
      await chmod(join(folder, 'pol.traineddata'), 0o644);
    },
    0,
  );
  await compose('restart', 'worker');
  await step(
    'in the worker, tesseract --list-langs shows Polish added',
    async () => {
      const languages = (await inWorker('tesseract --list-langs')).split('\n');
      expectEqual(
        languages.includes('extra/pol'),
        true,
        `extra/pol in ${JSON.stringify(languages)}`,
      );
    },
    readingSeconds,
  );
  await step(
    'the Languages on this server box shows Polish · Added, and no longer warns about it',
    async () => {
      const answer = await languagesOnServer(cookie);
      const chip = answer.installed.find(({ code }) => code === 'pol');
      expectEqual(chip && `${chip.name} · ${kindWords[chip.kind]}`, 'Polish · Added', 'chip');
      expectEqual(answer.missing, [], 'ticked languages not installed');
    },
    readingSeconds,
  );
  await step(
    'POST /api/v1/plugin-calls/ocr/run-ocr reads brief.jpg again once the worker is back',
    async () => {
      const ran = await ocrCall(cookie, 'run-ocr', letter);
      expectEqual(ran.status, 200, 'run-ocr status');
    },
    readingSeconds,
  );
  await isFoundByText(cookie, letter, 'Größe', 'brief.jpg read with Polish added', readingSeconds);
  await step('brief.jpg is Done, read in Polish', async () => {
    const { status, missingLanguages } = await ocrStatus(cookie, letter);
    expectEqual({ status, missingLanguages }, { status: 'done', missingLanguages: [] }, 'status');
  });
  await step('PATCH /api/v1/plugins/ocr/settings puts Languages back to English', () =>
    saveLanguages(cookie, ['eng']),
  );
}

/**
 * After the restart, as the owner (`cookie`), before the other uploads: the receipt is still found
 * by "Starbucks" and the scans as before, then OCR is turned off, so the uploads after it are never
 * read.
 */
export async function ocrOutlivesRestart(cookie: string, read: OcrRead): Promise<void> {
  await isFoundByText(cookie, read.receipt, 'Starbucks', 'receipt.jpg after the api restarts');
  await scansAreFound(cookie, read, ' after the api restarts');
  await step('OCR is still on after the restart', async () => {
    expectEqual((await ocr(cookie)).state, 'enabled', 'OCR state');
  });
  await step(
    'POST /api/v1/plugins/ocr/disable turns OCR off',
    async () => {
      const disabled = await post('/api/v1/plugins/ocr/disable', {}, cookie);
      expectEqual(disabled.status, 200, 'POST /api/v1/plugins/ocr/disable status');
    },
    0,
  );
}
