// `pnpm smoke`: boots the real install (compose.yaml) under its own project name, checks it through the
// web port the way a self-hoster would, restarts the api, checks again, and always removes everything it made.
// First, `/api/v1/openapi.json` must answer this release's public OpenAPI file byte for byte, which
// proves the file ships in the api image, and `/api/docs` with Scalar's bundle must answer too, and
// `/api/third-party-notices.txt` and `/third-party-notices.txt` the notices each image's build wrote, and
// `/license.txt` and `/licenses` the core license, all signed out (scripts/smoke-notices.ts). After setup,
// api:9464 and worker:9464 serve metrics in the network to the token only, never via web (scripts/smoke-metrics.ts),
// and web, the api and the worker each report to the fake Sentry-format receiver (scripts/smoke-error-reports.ts).
// Before the restart, while the organization has no documents, the Playwright browser tests
// (apps/web/browser-tests) sign the setup's owner in and out, upload, preview and download files, invite a
// teammate who joins with the copied link, pick a new teammate in a user field and deactivate them,
// check what a Viewer sees, give two invited Members "Can view" and "Can edit" on a folder (one
// only previews, the other uploads and renames until lowered to "Can view"), limit one document in a
// folder to one of two invited Members (the other loses it from the folder, search and its link, even
// once it moves to the top), search from the top bar, narrow a search with key words and fix a misspelled one from the mistake card,
// click the search page's Tags, Type and Uploaded by filters into a link the Viewer opens, read
// an upload (its event delivered to search text and thumbnail), rename (its event saved, nothing listening) and tag in the audit log and a folder delete folded there (the Viewer has no audit log), find a document by a word inside its file through its versions, and filter by field values and a tag into a link the Viewer opens, export a folder (built by the worker, downloaded from the tray, its ZIP read back, deleted on the Exports page), in Chromium. That Viewer joins
// through an invite link just before, and their upload through the api is refused.
// A 20 MB upload is then downloaded before and after the restart, byte for byte, and a tag put on it
// (refused to the Viewer) is still on it after the restart, as are the exact "1234.50" set in a number
// field, which an amount filter still finds it by, the Viewer set in a user field, the plain day
// "2026-03-12" set in a date field, "2026-03-12T09:30:00.000Z" saved for "2026-03-12T10:30+01:00" in a
// date and time field, the full "https://acme.com" saved for a bare "acme.com" in a link field, the
// answer `false` set in a yes/no field and the options A and B ticked in a multi-select field
// (scripts/smoke-fields.ts). Folders made and filed into before the restart are still there after it, and deleting one trashes its document
// (scripts/smoke-folders.ts). The same bytes uploaded twice are both kept, the second reply's duplicateOf
// names the first, and the duplicate check agrees before and after the restart (scripts/smoke-duplicates.ts).
// A second version with a Change note added before the restart (a Viewer's is refused) is still in the
// history after it, and the first version still downloads byte for byte. The 20 MB file, given a small
// second version, is restored as version 3: it downloads whole before and after the restart, and the
// history still shows version 3 restored from 1 (scripts/smoke-versions.ts). The 20 MB file, titled
// "Smoke big file from Zürich", is found by searching the accent-free "zurich", alone and with its
// tag as a key word, by the Viewer too, before and after the restart, an empty search is refused
// with 400, and `custmer:x` is refused guessing `customer:x` (scripts/smoke-search.ts).
// The worker and Valkey are healthy, and a real PNG, PDF and text file get WebP thumbnails; after the
// api and the worker restart a fresh upload still gets one, and thumbnails still arrive after the
// worker or Valkey were stopped for a while (scripts/smoke-thumbnails.ts). Each of those uploads'
// document.created events, read from its audit entry, is delivered to search text and thumbnail,
// still after the restart; one uploaded while the worker is stopped waits until it is back
// (scripts/smoke-events.ts). A real text PDF, a DOCX
// and a DOC are each found by a word only inside them, the image holds no LibreOffice or Java, and
// the outages also leave an upload's text unread until the worker and Valkey are back, then read
// (scripts/smoke-file-texts.ts). A sign-in and an upload from a made-up visitor IP are recorded in
// the audit log with that IP, not the web container's, and both entries are still there after the
// restart (scripts/smoke-audit.ts). A documents:read access token made through the api lists the
// 20 MB file with only the Bearer header, no cookie, before and after the restart, and once revoked
// gets 401 with `WWW-Authenticate: Bearer` (scripts/smoke-access-tokens.ts). The api client is packed
// as it will be published, installed from the tarball into an empty folder, and the example it ships
// files "Invoice March.pdf" in "Finance" tagged "Paid" on Node, Bun and Deno (pinned Docker images),
// its download matching byte for byte (scripts/smoke-api-client.ts). The stack's plugins folder is a
// throwaway one holding the built Hello, "Too New" (needs PaperStack >=99) and "Broken" (an unreadable
// manifest): the list shows Hello available and Too New not fitting, Hello is installed and turned on
// through the api, is still on with its process running in the worker after the restart, and is then
// turned off and uninstalled; in the browser tests before, the Owner walks the same steps on Settings ›
// Plugins (scripts/smoke-plugins.ts). The folder also holds the built "Auto-tag by file type": turned on
// through the api, it tags an uploaded PDF "PDF" as its doer in the audit log, still tags a fresh upload
// after the restart and one made while the worker was stopped once it is back, and once turned off
// leaves an upload untagged (scripts/smoke-plugin-events.ts); its older version's data is upgraded at
// the restart (scripts/smoke-plugin-data.ts), and in the browser tests before, the Owner sees its
// records counted, kept as a Kept row on uninstall, picked up by "Install again" and deleted on
// a last uninstall, her documents and tags untouched. Auto-tag's PDF tag renamed to "Scans"
// tags a fresh PDF "Scans", and the test-only Settings check in the folder gets its signature and an
// API key (a secret) saved; after the restart both are kept, the key still set, and turning Settings
// check on runs its hook in the worker with the key unlocked by the environment's key, which no log
// holds; early on, the api and the worker each refuse to start without SECRETS_KEY
// (scripts/smoke-plugin-settings.ts). Auto-tag's "Tag existing documents", clicked before the
// restart, ends finished with every document tagged by its type and is the same after the restart;
// a run made while the worker is stopped is stopped by turning Auto-tag off
// (scripts/smoke-plugin-jobs.ts). While Auto-tag is on, `plugin-ui` lists its Re-tag button, menu
// item and section, its UI file is served byte for byte as built, cached for good, before and after
// the restart, and it is "Official"; once off it is left out, and the test-only "Big UI" (a UI file
// over 2 MB) is "Can't be read" (scripts/smoke-plugin-ui.ts). It also lists Auto-tag's tab, fact
// line, list action and row-menu item; its fact answers, its Re-tag list action on 2 documents
// ends finished with the start the owner's and the tags Auto-tag's, still read after the restart,
// its settings call refuses a token, and once off it starts nothing (scripts/smoke-plugin-points.ts). "File PDFs into a folder", which needs
// Auto-tag >=1.0.0, is refused turning on before the restart ("0.9.0 is here") and files a fresh PDF
// into "PDFs" after it, then is turned off and uninstalled (scripts/smoke-pdf-folder.ts). The
// community Word count, turned on, is listed sandboxed with a frame address whose page is sent
// locked down and is the same bytes after the restart, `404` once off; web pages carry the web CSP;
// a Viewer is refused a limited-folder document through it; and a cookie read sent with `Origin:
// null` is refused (scripts/smoke-plugin-frames.ts). In the browser tests before, the test-only
// "Escape check" finds every way out of its frame blocked, and "Busy loop" records how the page
// takes a frame stuck for 6 seconds.
// Then OCR, built into the api image: its programs run in the worker, it is listed from the built-in
// plugins place as an available official plugin, is installed and turned on, and finds an uploaded
// receipt.jpg by "Starbucks", still after the restart, when it is turned off again; the step prints
// what OCR costs the api image (scripts/smoke-ocr.ts, run from scripts/smoke-auto-tag.ts). Its "OCR"
// section is listed in plugin-ui from the UI file built into the image, its status call answers Done
// for the receipt, and its run-ocr reads it again to Done for a Member and is refused a Viewer. Poppler
// and vips run in the worker, and Ali's scans are found: the scanned Contract-scan.pdf by "Harrowgate",
// the fax Order.tiff by "4471", and after version 2 of the contract by "Glasgow", no longer by
// "Bristol", also after the restart. Its added languages folder (OCR_LANGUAGES_FOLDER) is checked too (scripts/smoke-ocr.ts). In the
// browser tests before, the Owner installs and turns on OCR on Settings › Plugins, finds a receipt
// by "Starbucks" in bold, turns OCR off (a second receipt isn't read) and uninstalls it, the first
// receipt still found; then a Member watches a receipt go Waiting, Reading… and Done in its OCR
// section, copies its text and reads it again, and a Viewer sees it all but "Run OCR again"; and with
// OCR on, a scanned contract is found by "Harrowgate" in bold, a fax by "4471" and a typed PDF by its
// own words, and after the contract's version 2 "Glasgow" finds it and "Bristol" no longer does.
// Then AI, built into the api image beside OCR: the owner installs and turns it on and points it at
// the fake AI server from compose.smoke.yaml; an uploaded text invoice gets a title and a description
// suggestion and the tags "invoice" and the new "Q3-2026", the fake having received its file name and
// words with the key only as `Authorization: Bearer`, the Member accepts the title with a small edit,
// the Viewer's "Suggest" is refused, the owner accepts both tags ("Q3-2026" created with the owner as
// doer), a scanned invoice PDF gets suggestions once OCR has read it (the fake receiving "INV-2041"),
// then, with Title, Tags and Fields set to Fill in automatically by `paperstack plugin settings ai
// --set …`, the scanned invoice.pdf gets its title, the tags "invoice" and "acme" and its five
// field values filled in, its description and "Q3-2026" waiting (never created), "Suggest with AI"
// runs on three documents to a finished run, and AI is uninstalled with its data
// (scripts/smoke-ai.ts and scripts/smoke-ai-fill.ts, run from scripts/smoke-auto-tag.ts). In the browser tests before, the Owner sets AI up on
// its settings page, the key never coming back, accepts an edited title and rejects the description,
// and a Viewer sees the suggestions with no buttons (apps/web/browser-tests/plugin-ai.spec.ts); a photo
// with no words yet gets its suggestions after "Run OCR" (apps/web/browser-tests/plugin-ai-scans.spec.ts);
// a new invoice gets the existing tags "invoice" and "acme" in their colours and a dashed new "Q3-2026",
// the two accepted and the new one rejected, never made (apps/web/browser-tests/plugin-ai-tags.spec.ts).
// With Title, Tags and Fields set to Fill in automatically on AI's settings page, the scanned
// invoice.pdf shows them filled in and its description and "Q3-2026" waiting, "Undo Total" empties
// the Total, and "Suggest with AI" on 20 older documents ends done on all 20
// (apps/web/browser-tests/plugin-ai-settings.spec.ts).
// Last comes the S3 pass: a Garage from compose.smoke.yaml starts, the api restarts with the S3 settings a
// self-hoster would put in .env, reports storage ok, and a file goes into the bucket and comes back whole,
// one restore adds exactly one object to the bucket and downloads whole, then the document is deleted
// for good and leaves the bucket (scripts/smoke-s3.ts).
// Early on, the default install (no SMTP settings) must say email isn't set up, and the rescue command
// (`paperstack reset-password`) must print a working reset link only in its own output, and the
// hardening must hold: the plain session cookie over http, the `__Host-` one with Secure over https, a
// cross-site POST refused, and the signed-out flood limit from one made-up IP (scripts/smoke-hardening.ts).
// Then a second, short-lived Compose project from the same images, with its own empty database and only
// Auto-tag in its plugins folder, is set up with `paperstack setup` and walks Auto-tag through `paperstack
// plugin list/install/enable/disable/remove` as its Owner, each `--json` matching the api's answer and
// each change marked "via the command line" in the audit log; the worker and `docker compose run --rm`
// are refused, the door's socket opens only for the app's user and only in the api container, and the
// setup password never reaches the api log; the project is removed after (scripts/smoke-command-line.ts).
// Then a third one, filled (plugins, secrets, versions, tags, fields, OCR text, AI suggestions), is
// backed up while uploads go on, checked ("Backup OK", no secret in it), removed with its volumes
// and restored onto a fresh one: the owner signs in with his old password and sees it all as before,
// byte for byte, the audit log adds "restored from backup", a plugin secret still unlocks, a
// Member's old session fails, and a restore onto data is refused without --replace
// (scripts/smoke-backup.ts, run as its own process on its own web port).
// Then a fourth one, on local disk with email going to a Mailpit, gets "Invoices 2026" filled
// (versions, a tag, an Amount, OCR text, a View-only, a limited and a trashed document) and a
// Member's export of it through the api: built by the worker, emailed, downloaded whole and resumed
// with Range, every file's SHA-256 and documents.csv the api's, nothing past his level in it, and
// only its starter may download it. Then `paperstack export --as … --folder "Invoices 2026"` saves
// an owner-only ZIP into the backups folder, `--output -` sends the same files, `--organization` is
// refused a Member and the worker's container refuses the command (scripts/smoke-export.ts, run as
// its own process on its own web port).
// Last comes the email pass:
// a Mailpit from compose.smoke.yaml starts, the api restarts with the email settings a self-hoster would put
// in .env, a test email is read back over Mailpit's API, and the `@email`-tagged browser tests run: the
// owner verifies their email first (in the first browser run, they only see it can't be sent yet), then
// one sends a test email from Settings › Email, one invites a teammate who joins with the emailed link,
// one resets a forgotten password, and in the access tokens demo an emailed-in Member makes a
// documents:read token on Profile that the owner revokes from Settings › Access tokens. At the very end, the `@deactivate`-tagged browser test (left out of
// the earlier runs) deactivates the signed-in Viewer from the Team page and reactivates them.
// Each browser run comes from its own made-up IP, so the sign-ins of the script and of the earlier
// runs never use up the sign-in brake (30 per IP in 15 minutes) of a later one.
// `pnpm smoke --no-build` uses images already loaded (the release workflow builds them first).
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { realPdf } from '@paperstack/config/test-files';
import {
  apiIsReady,
  checksAllowedTypes,
  downloadFile,
  unknownDownloadIs404,
  editTitle,
  expectEqual,
  get,
  latestEmailTo,
  listDocuments,
  mailpitUrl,
  makeViewer,
  ownerIsUnverified,
  post,
  postBodyStart,
  setupIsDone,
  sha256,
  signIn,
  statusIsAllUp,
  step,
  trashAndRestore,
  uploadFile,
  webUrl,
  type Viewer,
} from './smoke-http.ts';
import {
  allProfiles,
  cleanUp,
  compose,
  composeResult,
  envSettings,
  inApi,
  rootDir,
  setupCodesInApiLog,
  storageFolder,
  waitSeconds,
} from './smoke-compose.ts';
import { s3Pass } from './smoke-s3.ts';
import { rescueCommand } from './smoke-rescue.ts';
import { commandLinePass } from './smoke-command-line.ts';
import { backupPassOnItsOwn as backupPass } from './smoke-backup.ts';
import { exportPassOnItsOwn as exportPass } from './smoke-export.ts';
import { hardeningHolds } from './smoke-hardening.ts';
import { metricsAreServedPrivately } from './smoke-metrics.ts';
import { errorReportsReachTheTracker } from './smoke-error-reports.ts';
import { imageNoticesAreServed, licensesAreServed } from './smoke-notices.ts';
import { deleteInvoices, fileInFolders, foldersAreKept } from './smoke-folders.ts';
import { checkAgrees, uploadTwice } from './smoke-duplicates.ts';
import {
  addSecondVersion,
  restoreBigFile,
  restoreIsKept,
  versionsAreKept,
} from './smoke-versions.ts';
import * as fieldSmoke from './smoke-fields.ts';
import { isTagged, tagDocument } from './smoke-tags.ts';
import { searchFinds, searchGuesses } from './smoke-search.ts';
import {
  thumbnailsAfterRestart,
  thumbnailsAreMade,
  backgroundJobsSurviveOutages,
} from './smoke-thumbnails.ts';
import { fileTextsAreRead } from './smoke-file-texts.ts';
import { auditedFromVisitor, auditIsKept } from './smoke-audit.ts';
import { tokenListsDocuments, tokenOutlivesRestartUntilRevoked } from './smoke-access-tokens.ts';
import { clientExampleRuns } from './smoke-api-client.ts';
import * as pluginSmoke from './smoke-plugins.ts';
import { autoTagAfterRestart, autoTagBeforeRestart } from './smoke-auto-tag.ts';
import * as settingsSmoke from './smoke-plugin-settings.ts';
import { publicOpenApiFile, thisReleaseVersion } from './repo.ts';

const rootVersion = thisReleaseVersion().text;

const pluginsFolder = await pluginSmoke.mountedPluginsFolder();
const ocrFolder = await pluginSmoke.mountedOcrLanguagesFolder();
const cleanUpAll = () => cleanUp().finally(() => pluginsFolder.removeAll().then(ocrFolder.remove));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void cleanUpAll().finally(() => process.exit(1));
  });
}

/** A file put straight into the api's storage folder, to prove the folder outlives restarts. */
const restartProbe = { path: `${storageFolder}/smoke-restart-probe`, content: 'kept' };

interface Owner {
  email: string;
  password: string;
  ownerName: string;
  organizationName: string;
}

/**
 * The made-up IP (a documentation address) each browser run comes from, by its tag: web trusts
 * forwarded headers from the script's private address, so each run gets its own sign-in brake.
 */
const browserRunIps: Record<string, string> = {
  all: '203.0.113.80',
  '@email': '203.0.113.81',
  '@deactivate': '203.0.113.82',
};

/**
 * Runs the Playwright browser tests on the smoke stack, signing in as `owner`, and as `viewer` for
 * the Viewer's tests; throws when any fails. `tag` limits them to the tests with that tag (such as
 * `@email`), or leaves out the `@deactivate` one, which runs on its own last; `env` adds settings
 * (such as the Mailpit's address for the email flows). Each run comes from its own made-up IP
 * (`browserRunIps`).
 */
async function runBrowserTests(
  owner: Owner,
  viewer: Viewer,
  { tag, env = {} }: { tag?: string; env?: Record<string, string> } = {},
): Promise<void> {
  console.log(`\nRunning the browser tests${tag === undefined ? '' : ` (${tag})`} in Chromium`);
  // Not spawnSync: while the tests run, web closes this script's idle keep-alive connections, and
  // a blocked event loop would not notice, so the next fetch would go out on a closed connection.
  const filter = tag === undefined ? ['--grep-invert', '@deactivate'] : ['--grep', tag];
  const tests = spawn('pnpm', ['--filter', '@paperstack/web', 'test:browser', ...filter], {
    cwd: rootDir,
    env: {
      ...process.env,
      BROWSER_TESTS_URL: webUrl,
      BROWSER_TESTS_EMAIL: owner.email,
      BROWSER_TESTS_PASSWORD: owner.password,
      BROWSER_TESTS_NAME: owner.ownerName,
      BROWSER_TESTS_ORGANIZATION: owner.organizationName,
      BROWSER_TESTS_VIEWER_EMAIL: viewer.email,
      BROWSER_TESTS_VIEWER_PASSWORD: viewer.password,
      BROWSER_TESTS_FORWARDED_FOR: browserRunIps[tag ?? 'all'] ?? '',
      ...env,
    },
    stdio: 'inherit',
  });
  const [status] = (await once(tests, 'exit')) as [number | null];
  if (status !== 0) {
    throw new Error(`the browser tests exited with ${String(status)}`);
  }
  console.log('ok - the browser tests pass');
}

async function smoke(): Promise<void> {
  const noBuild = process.argv.includes('--no-build');
  await compose(
    'up',
    noBuild ? '--no-build' : '--build',
    '--wait',
    '--wait-timeout',
    String(waitSeconds),
  );

  await step(
    'GET /api/ready answers 200 with database and storage ok through the web port',
    apiIsReady,
  );
  await step(`GET /api/health reports version ${rootVersion}`, async () => {
    const health = await get('/api/health');
    expectEqual(health.status, 200, 'GET /api/health status');
    expectEqual((JSON.parse(health.body) as { version?: unknown }).version, rootVersion, 'version');
  });
  await step("GET /api/v1/openapi.json answers this release's public OpenAPI file", async () => {
    const document = await get('/api/v1/openapi.json');
    expectEqual(document.status, 200, 'GET /api/v1/openapi.json status');
    expectEqual(
      sha256(Buffer.from(document.body)),
      sha256(readFileSync(publicOpenApiFile)),
      'SHA-256 of the served document',
    );
  });
  await step(
    'GET /api/docs answers the API docs page and Scalar from the install itself',
    async () => {
      const page = await get('/api/docs');
      expectEqual(page.status, 200, 'GET /api/docs status');
      const scalar = await get('/api/docs/scalar.js');
      expectEqual(scalar.status, 200, 'GET /api/docs/scalar.js status');
    },
  );
  await step("GET each image's third-party notices (api and web), signed out", () =>
    imageNoticesAreServed(rootVersion),
  );
  await step('GET /license.txt and /licenses show the core license, signed out', licensesAreServed);
  await step('GET /status shows Web, API, Database, Storage and Queue server up', () =>
    statusIsAllUp(rootVersion),
  );
  await step('GET /api/v1/setup reports setup not done on a fresh install', () =>
    setupIsDone(false),
  );
  await step('GET / sends a fresh install to /setup', async () => {
    const home = await get('/');
    expectEqual(home.status, 307, 'GET / status');
    expectEqual(home.redirectsTo, '/setup', 'redirect target');
  });

  let setupCode = '';
  await step('docker compose logs api shows one setup code', async () => {
    const codes = await setupCodesInApiLog();
    expectEqual(codes.length, 1, 'setup codes in the api log');
    setupCode = codes[0] ?? '';
  });

  // A long passphrase that isn't the email or organization name, so the password rules keep accepting it.
  const finishSetup = {
    organizationName: 'Smoke Test Works',
    ownerName: 'Smoke Owner',
    email: 'owner@smoke.example',
    password: 'violet harbour kettles hum 4 lanterns',
    setupCode,
  };
  await step('POST /api/v1/setup with the logged code creates the organization', async () => {
    const created = await post('/api/v1/setup', finishSetup);
    expectEqual(created.status, 201, 'POST /api/v1/setup status');
    const result = JSON.parse(created.body) as {
      organization?: { name?: unknown };
      owner?: { email?: unknown };
    };
    expectEqual(result.organization?.name, finishSetup.organizationName, 'organization name');
    expectEqual(result.owner?.email, finishSetup.email, 'owner email');
  });
  await step('GET /api/v1/setup reports setup done', () => setupIsDone(true));
  await step('GET / sends a signed-out visitor to /sign-in once setup is done', async () => {
    const home = await get('/');
    expectEqual(home.status, 307, 'GET / status');
    expectEqual(home.redirectsTo, '/sign-in', 'redirect target');
  });
  await step('GET /setup sends to / once setup is done', async () => {
    const setupPage = await get('/setup');
    expectEqual(setupPage.status, 307, 'GET /setup status');
    expectEqual(setupPage.redirectsTo, '/', 'redirect target');
  });
  await step('POST /api/v1/setup again answers 409 setup_already_done', async () => {
    const again = await post('/api/v1/setup', finishSetup);
    expectEqual(again.status, 409, 'POST /api/v1/setup status');
    expectEqual((JSON.parse(again.body) as { code?: unknown }).code, 'setup_already_done', 'code');
  });
  await metricsAreServedPrivately(finishSetup, rootVersion);
  await errorReportsReachTheTracker(finishSetup, rootVersion);

  await step(
    'an upload announcing 200 MB is refused with 413 before the file is sent',
    async () => {
      const cookie = await signIn(finishSetup.email, finishSetup.password);
      const started = Date.now();
      const refused = await postBodyStart(
        '/api/v1/documents',
        {
          cookie,
          'content-type': 'multipart/form-data; boundary=smoke',
          'content-length': String(200 * 1024 * 1024),
        },
        '--smoke\r\n',
      );
      const waited = Date.now() - started;
      if (waited > 5000) {
        throw new Error(`the 413 came after ${String(waited)} ms, expected within 5000 ms`);
      }
      expectEqual(refused.status, 413, 'POST /api/v1/documents status');
      const problem = JSON.parse(refused.body) as { code?: unknown; maxSizeBytes?: unknown };
      expectEqual(problem.code, 'file_too_large', 'code');
      expectEqual(problem.maxSizeBytes, 100 * 1024 * 1024, 'maxSizeBytes');
    },
  );

  let cookie = await signIn(finishSetup.email, finishSetup.password);
  await step('GET /api/v1/email says email is not set up on the default install', async () => {
    const email = await get('/api/v1/email', cookie);
    expectEqual(email.status, 200, 'GET /api/v1/email status');
    expectEqual(JSON.parse(email.body), { setUp: false }, 'email');
  });
  await step('POST /api/v1/email/test answers 409 email_not_set_up', async () => {
    const sent = await post('/api/v1/email/test', { to: finishSetup.email }, cookie);
    expectEqual(sent.status, 409, 'POST /api/v1/email/test status');
    expectEqual((JSON.parse(sent.body) as { code?: unknown }).code, 'email_not_set_up', 'code');
  });

  await step('GET /api/v1/me says the new owner is not verified yet', () =>
    ownerIsUnverified(cookie),
  );

  const composeCaptured = (args: string[]) =>
    composeResult(args, { stdout: 'pipe', stderr: 'pipe' });
  await rescueCommand(composeCaptured, finishSetup.email);
  await hardeningHolds(finishSetup);
  await commandLinePass();
  await backupPass();
  await exportPass();
  await settingsSmoke.secretsKeyIsRequired(composeCaptured);

  const viewer = await makeViewer(cookie);

  // The browser tests start from an organization with no documents, so they run before the upload below.
  // The `@email`-tagged flows among them are skipped: they only run in the email pass.
  await runBrowserTests(finishSetup, viewer);
  // The change-password flow among them ends the owner's other sessions, this one too.
  cookie = await signIn(finishSetup.email, finishSetup.password);

  await step(
    'GET /api/v1/uploads/limits lists the allowed types; a program renamed invoice.pdf gets 415',
    () => checksAllowedTypes(cookie),
  );

  const bigFile = { name: 'smoke-20-mb.pdf', bytes: realPdf(20 * 1024 * 1024) };
  let uploadedId = '';
  // Sent once: trying again would upload a second copy.
  await step(
    'POST /api/v1/documents keeps a 20 MB file and answers 201',
    async () => {
      const uploaded = await uploadFile(cookie, bigFile.name, bigFile.bytes);
      expectEqual(uploaded.status, 201, 'POST /api/v1/documents status');
      uploadedId = uploaded.document.id;
    },
    0,
  );
  const bigDocument = {
    title: 'smoke-20-mb',
    fileName: bigFile.name,
    sizeBytes: bigFile.bytes.length,
  };
  const isListed = async () => {
    const listed = (await listDocuments(cookie)).find(({ id }) => id === uploadedId);
    expectEqual(
      {
        title: listed?.title,
        fileName: listed?.fileName,
        mimeType: listed?.mimeType,
        sizeBytes: listed?.sizeBytes,
      },
      { ...bigDocument, mimeType: 'application/pdf' },
      'listed document',
    );
  };
  await step('GET /api/v1/documents lists the 20 MB file as a PDF', isListed);
  await step('GET /api/v1/documents/{id} answers the 20 MB file with its title', async () => {
    const one = await get(`/api/v1/documents/${uploadedId}`, cookie);
    const { title, fileName, sizeBytes } = JSON.parse(one.body) as Record<string, unknown>;
    expectEqual(
      { status: one.status, title, fileName, sizeBytes },
      { status: 200, ...bigDocument },
      'document',
    );
  });
  const downloadsWhole = async () => {
    const download = await downloadFile(cookie, uploadedId);
    expectEqual(
      download,
      {
        status: 200,
        sha256: sha256(bigFile.bytes),
        contentLength: String(bigFile.bytes.length),
        contentDisposition: `attachment; filename="${bigFile.name}"`,
      },
      'download',
    );
  };
  await step('GET /api/v1/documents/{id}/download sends the 20 MB file back whole', downloadsWhole);
  const viewerCookie = await signIn(viewer.email, viewer.password);
  bigDocument.title = await editTitle(uploadedId, cookie, viewerCookie);
  const tag = await tagDocument(cookie, viewerCookie, uploadedId);
  const amount = await fieldSmoke.fillNumberField(cookie, viewerCookie, uploadedId);
  const reviewer = await fieldSmoke.fillUserField(cookie, viewerCookie, uploadedId);
  const typed = await fieldSmoke.fillTypedFields(cookie, uploadedId);
  const regions = await fieldSmoke.tickRegions(cookie, viewerCookie, uploadedId);
  // The tag stays on the document through the trash and back.
  await trashAndRestore(cookie, uploadedId);
  const filed = await fileInFolders(cookie);
  const keptTwice = await uploadTwice(cookie);
  await checkAgrees(cookie, keptTwice, '');
  const versioned = await addSecondVersion(cookie, viewerCookie);
  await restoreBigFile(cookie, uploadedId);
  await step('the restored 20 MB file downloads whole', downloadsWhole);
  await searchFinds(cookie, viewerCookie, { documentId: uploadedId, tagName: tag.name });
  await searchGuesses(cookie);
  const pictured = await thumbnailsAreMade(cookie);
  await fileTextsAreRead(cookie);
  await step('GET /api/v1/documents/{id}/download answers 404 for an unknown id', () =>
    unknownDownloadIs404(cookie),
  );
  const audited = await auditedFromVisitor(finishSetup);
  const madeToken = await tokenListsDocuments(finishSetup, cookie, uploadedId);
  await clientExampleRuns(finishSetup, cookie);
  await pluginSmoke.helloIsTurnedOn(cookie);
  const autoTag = await autoTagBeforeRestart(cookie, viewerCookie, madeToken.token);

  await step('the storage folder is a mounted volume owned by node', async () => {
    expectEqual(await inApi(`stat -c '%U %a' ${storageFolder}`), 'node 700', 'owner and mode');
    expectEqual(await inApi(`grep -c ' ${storageFolder} ' /proc/mounts`), '1', 'mounts');
  });
  await inApi(`printf ${restartProbe.content} > ${restartProbe.path}`);
  await pluginsFolder.addExample('auto-tag', 'auto-tag'); // the newer Auto-tag, upgraded as the api starts
  await compose('restart', 'api', 'worker');
  await step('GET /api/ready answers 200 again after the api restarts', apiIsReady, waitSeconds);
  await step('a file in the storage folder is still there after the api restarts', async () => {
    expectEqual(await inApi(`cat ${restartProbe.path}`), restartProbe.content, 'kept file');
  });
  await step('setup is still done after the api restarts', () => setupIsDone(true));
  await step('the restarted api logs no new setup code', async () => {
    expectEqual(await setupCodesInApiLog(), [setupCode], 'setup codes in the api log');
  });
  await step('the 20 MB file is still listed after the api restarts', isListed);
  await step('the 20 MB file still downloads whole after the api restarts', downloadsWhole);
  await step('the 20 MB file still carries its tag after the api restarts', () =>
    isTagged(cookie, uploadedId, tag),
  );
  await fieldSmoke.fieldsAreKept(cookie, uploadedId, { amount, reviewer, typed, regions });
  await foldersAreKept(cookie, filed);
  await checkAgrees(cookie, keptTwice, ' after the api restarts');
  await versionsAreKept(cookie, versioned);
  await restoreIsKept(cookie, uploadedId);
  await searchFinds(
    cookie,
    viewerCookie,
    { documentId: uploadedId, tagName: tag.name },
    ' after the api restarts',
  );
  // Before the other uploads after the restart, so their events have no plugin among their handlers.
  await autoTagAfterRestart(cookie, autoTag);
  await thumbnailsAfterRestart(cookie, pictured);
  await backgroundJobsSurviveOutages(cookie);
  await auditIsKept(cookie, audited);
  await tokenOutlivesRestartUntilRevoked(cookie, madeToken, uploadedId);
  await pluginSmoke.helloOutlivesRestartUntilUninstalled(cookie);
  await deleteInvoices(cookie, filed);
  await step(
    'the storage folder holds the 20 MB file, its small version and its restored copy, owned by node, mode 600',
    async () => {
      // Stored as <organizationId>/<documentId>/<versionId>: one file per version under the document's folder.
      const found = await inApi(
        `find ${storageFolder} -path '*/${uploadedId}/*' -type f -exec stat -c '%s %U %a' {} +`,
      );
      const big = `${String(bigFile.bytes.length)} node 600`;
      expectEqual(found.split('\n').sort(), ['4096 node 600', big, big].sort(), 'stored files');
    },
  );

  await s3Pass(finishSetup);
  await emailPass(finishSetup, viewer);
  // Last, so no earlier step or browser test meets the Viewer deactivated.
  await runBrowserTests(finishSetup, viewer, { tag: '@deactivate' });
}

/**
 * Restarts the api with email set up (a Mailpit from compose.smoke.yaml), sends real test emails and
 * runs the `@email`-tagged browser tests.
 */
async function emailPass(owner: Owner, viewer: Viewer): Promise<void> {
  console.log('\nEmail pass: the api restarts with email going to a Mailpit');
  const fromAddress = 'docs@smoke.example';
  Object.assign(envSettings, {
    PUBLIC_URL: webUrl,
    SMTP_HOST: 'mailpit',
    SMTP_PORT: '1025',
    SMTP_SECURITY: 'none',
    SMTP_FROM_ADDRESS: fromAddress,
  });
  await compose(
    '--profile',
    'email',
    'up',
    '--no-build',
    '--wait',
    '--wait-timeout',
    String(waitSeconds),
    'mailpit',
  );
  await compose('up', '--no-build', '--wait', '--wait-timeout', String(waitSeconds));
  await step('GET /api/ready answers 200 after the api restarts with email set up', apiIsReady);

  const cookie = await signIn(owner.email, owner.password);
  await step('GET /api/v1/email says email is set up, with the settings in use', async () => {
    const email = await get('/api/v1/email', cookie);
    expectEqual(email.status, 200, 'GET /api/v1/email status');
    const { setUp, settings } = JSON.parse(email.body) as {
      setUp?: unknown;
      settings?: Record<string, unknown>;
    };
    expectEqual(
      { setUp, ...settings },
      {
        setUp: true,
        host: 'mailpit',
        security: 'none',
        port: 1025,
        portIsDefault: false,
        username: null,
        passwordSet: false,
        fromName: owner.organizationName,
        fromAddress,
        tlsSkipVerify: false,
        publicUrl: webUrl,
      },
      'email',
    );
  });
  const to = 'smoke-test-email@example.com';
  // Sent once: each send counts against the test email brake.
  await step(
    'POST /api/v1/email/test sends a test email and answers 200',
    async () => {
      const sent = await post('/api/v1/email/test', { to }, cookie);
      expectEqual(sent.status, 200, 'POST /api/v1/email/test status');
      expectEqual(JSON.parse(sent.body), { to }, 'answer');
    },
    0,
  );
  await step(
    'the test email reaches the Mailpit from the organization, linking to PUBLIC_URL',
    async () => {
      const email = await latestEmailTo(to);
      expectEqual(
        {
          to: email.To.map(({ Address }) => Address),
          subject: email.Subject,
          from: email.From,
        },
        {
          to: [to],
          subject: 'Test email from PaperStack',
          from: { Name: owner.organizationName, Address: fromAddress },
        },
        'email',
      );
      if (!email.HTML.includes(`href="${webUrl}"`) || !email.Text.includes(webUrl)) {
        throw new Error(`the test email does not link to ${webUrl}`);
      }
    },
  );

  // The verify browser flow stops (skips) for an owner who is already verified, so make sure it can't here.
  await step('GET /api/v1/me says the owner is not verified yet', () => ownerIsUnverified(cookie));

  // The email-tagged browser tests: verifying the owner's email first, then sending a test email,
  // inviting by email and resetting a forgotten password.
  await runBrowserTests(owner, viewer, {
    tag: '@email',
    env: { BROWSER_TESTS_MAILPIT_URL: mailpitUrl },
  });
}

try {
  await smoke();
  console.log('\nSmoke test passed');
} catch (error) {
  console.error('\nSmoke test failed:', error, '\n');
  try {
    await compose(...allProfiles, 'logs', '--no-color', '--timestamps');
  } catch (logError) {
    console.error(logError);
  }
  process.exitCode = 1;
} finally {
  await cleanUpAll();
}
