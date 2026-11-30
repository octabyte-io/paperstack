// The export pass of `pnpm smoke` (scripts/smoke.ts), run as a process of its own with WEB_PORT set to
// its project's web port, so the smoke's web helpers (scripts/smoke-http.ts) reach it: another
// short-lived Compose project from the same built images, on local disk, with email going to the
// smoke Mailpit (scripts/smoke-export-stack.ts). `paperstack setup` makes Sara the Owner and Ali joins
// as a Member; OCR is turned on. "Invoices 2026" gets March statement.pdf (two versions, tagged Paid,
// an Amount), a receipt photo with an accented name that OCR reads, "Taxes: Q1.pdf" (a name the ZIP
// must change), Board minutes limited to nobody (hidden from Ali), Old draft in the trash, and in
// its folder "Ali views only" (Ali named at View), Payroll. Ali exports "Invoices 2026" through the
// api; once the worker built it, the ready email reaches the Mailpit with the link to the Exports
// page; the ZIP downloads whole, then again cut off halfway and resumed with Range to the same bytes;
// every file's SHA-256 is the api's, documents.csv matches the api's documents, the receipt's OCR
// text is the api's; Payroll is only in left out.csv, and Board minutes and Old draft are nowhere.
// Ali's documents:read token downloads it, a token without that scope is refused, and Ali's download
// of Sara's export, and Sara's (the Owner's) of Ali's, answer 404. Then `paperstack export` on the
// same install (scripts/smoke-export-cli.ts). `SMOKE_EXPORT_KEEP=<folder>` keeps Ali's ZIP there, for
// the release's checks by hand (docs/releasing.md). The project, its volumes and its folders are
// removed at the end, whether or not it passed.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { realPdf, receiptPicture } from '@paperstack/config/test-files';
import { makeToken } from './smoke-access-tokens.ts';
import { turnOn } from './smoke-backup.ts';
import { rootDir } from './smoke-compose.ts';
import { cliExports } from './smoke-export-cli.ts';
import {
  ali,
  folderName,
  paperstackIn,
  removeExportStack,
  sara,
  showLogs,
  startInstall,
} from './smoke-export-stack.ts';
import {
  type ApiExport,
  type Downloaded,
  download,
  downloadWhole,
  filesAreTheApis,
  holdsNothingPastLevel,
  ocrText,
  resumesWithRange,
} from './smoke-export-zip.ts';
import {
  expectEqual,
  get,
  joinedTeammate,
  latestEmailTo,
  post,
  put,
  remove,
  sha256,
  signIn,
  step,
  uploadFile,
  webUrl,
} from './smoke-http.ts';
import { addVersion } from './smoke-versions.ts';

/** What was filled in "Invoices 2026" for Ali to export. */
interface Filled {
  saraCookie: string;
  aliCookie: string;
  folderId: string;
  amountId: string;
  /** The documents Ali may take: March statement, the receipt and Taxes: Q1. */
  taken: string[];
  receipt: string;
}

/** POSTs `body` to `path` as `cookie`, expecting 201; answers the made thing's id. */
async function made(path: string, body: unknown, cookie: string): Promise<string> {
  const answer = await post(path, body, cookie);
  expectEqual(answer.status, 201, `POST ${path} status (${answer.body})`);
  return (JSON.parse(answer.body) as { id: string }).id;
}

/** Uploads `name` into folder `folderId` as `cookie`; answers the document's id. */
async function upload(cookie: string, name: string, bytes: Buffer, folderId: string) {
  const uploaded = await uploadFile(cookie, name, bytes, folderId);
  expectEqual(uploaded.status, 201, `upload of ${name} status`);
  return uploaded.document.id;
}

/** Runs the export pass on its own Compose project, removing it at the end. */
async function exportPass(): Promise<void> {
  console.log('\nExport pass: a folder exported through the api and with paperstack export');
  try {
    await startInstall();
    const filled = await fill(await setUp());
    const alis = await aliExports(filled);
    const saras = await onlyTheStarterDownloads(filled, alis);
    await cliExports(saras);
  } catch (error) {
    await showLogs();
    throw error;
  } finally {
    await removeExportStack();
  }
}

/** `paperstack setup` makes Sara the Owner. Answers her cookie. */
async function setUp(): Promise<string> {
  await step(
    'docker compose exec api paperstack setup --password-stdin makes Sara the Owner',
    async () => {
      const ran = await paperstackIn(
        'api',
        [
          ...['setup', '--organization', sara.organization, '--name', sara.name],
          ...['--email', sara.email, '--password-stdin'],
        ],
        `${sara.password}\n`,
      );
      expectEqual(ran.status, 0, `exit code (${ran.stderr})`);
    },
    0,
  );
  return signIn(sara.email, sara.password);
}

/** Fills "Invoices 2026" as Sara (`saraCookie`) once Ali has joined and OCR is on. */
async function fill(saraCookie: string): Promise<Filled> {
  const filled = {
    saraCookie,
    aliCookie: '',
    folderId: '',
    amountId: '',
    taken: [''],
    receipt: '',
  };
  // Each sent once: trying again would make a second one, or be refused.
  await step(
    'Ali joins as a Member with Sara’s invite link',
    async () => {
      filled.aliCookie = await joinedTeammate(saraCookie, ali);
    },
    0,
  );
  await turnOn(saraCookie, 'ocr', ['documents:write']);
  await step(
    `Sara files ${folderName}: versions, a tag, an Amount, a receipt, a hidden, a trashed and a View-only document`,
    async () => {
      const me = await get('/api/v1/me', filled.aliCookie);
      const aliId = (JSON.parse(me.body) as { user: { id: string } }).user.id;
      const folderId = await made(
        '/api/v1/folders',
        { name: folderName, parentId: null },
        saraCookie,
      );
      const viewOnly = await made(
        '/api/v1/folders',
        { name: 'Ali views only', parentId: folderId },
        saraCookie,
      );
      const named = await put(`/api/v1/folders/${viewOnly}/access/people/${aliId}`, saraCookie, {
        level: 'view',
      });
      expectEqual(named.status, 200, `naming Ali at View status (${named.body})`);
      const tagId = await made('/api/v1/tags', { name: 'Paid', color: 'green' }, saraCookie);
      const amountId = await made('/api/v1/fields', { name: 'Amount', type: 'number' }, saraCookie);

      // Big enough for a download to be cut off halfway.
      const march = await upload(saraCookie, 'March statement.pdf', realPdf(3_000_000), folderId);
      expectEqual(
        (await put(`/api/v1/documents/${march}/tags/${tagId}`, saraCookie)).status,
        200,
        'tag status',
      );
      const amount = await put(`/api/v1/documents/${march}/fields/${amountId}`, saraCookie, {
        value: '1234.50',
      });
      expectEqual(amount.status, 200, 'Amount status');
      const second = { name: 'March statement.pdf', bytes: realPdf(4096) };
      expectEqual(
        await addVersion(saraCookie, march, second, 'Corrected total'),
        201,
        'version status',
      );
      const receipt = await upload(
        saraCookie,
        'Reçu café.jpg',
        await receiptPicture('jpg'),
        folderId,
      );
      const taxes = await upload(saraCookie, 'Taxes: Q1.pdf', realPdf(2048), folderId);
      await upload(saraCookie, 'Payroll.pdf', realPdf(2049), viewOnly);
      const minutes = await upload(saraCookie, 'Board minutes.pdf', realPdf(2050), folderId);
      const limited = await put(`/api/v1/documents/${minutes}/access/limited`, saraCookie, {
        limited: true,
        people: [],
      });
      expectEqual(limited.status, 200, `limiting Board minutes status (${limited.body})`);
      const draft = await upload(saraCookie, 'Old draft.pdf', realPdf(2051), folderId);
      expectEqual(
        (await remove(`/api/v1/documents/${draft}`, saraCookie)).status,
        204,
        'trash status',
      );
      Object.assign(filled, { folderId, amountId, taken: [march, receipt, taxes], receipt });
    },
    0,
  );
  await step(
    'OCR reads "Starbucks" on the receipt',
    async () => {
      expectEqual(
        (await ocrText(saraCookie, filled.receipt)).includes('Starbucks'),
        true,
        'OCR text',
      );
    },
    120,
  );
  return filled;
}

/** Starts an export of "Invoices 2026" as `cookie` and waits until the worker built it. */
async function builtExport(cookie: string, filled: Filled, who: string): Promise<ApiExport> {
  let started: ApiExport | undefined;
  await step(
    `POST /api/v1/exports starts ${who}’s export of ${folderName}: 202`,
    async () => {
      const answer = await post(
        '/api/v1/exports',
        { scope: 'folder', folderId: filled.folderId, versions: 'all' },
        cookie,
      );
      expectEqual(answer.status, 202, `POST /api/v1/exports status (${answer.body})`);
      started = JSON.parse(answer.body) as ApiExport;
    },
    0,
  );
  let built: ApiExport | undefined;
  await step(
    `the worker builds ${who}’s export to ready`,
    async () => {
      built = JSON.parse(
        (await get(`/api/v1/exports/${started?.id ?? ''}`, cookie)).body,
      ) as ApiExport;
      expectEqual(built.state, 'ready', 'state');
    },
    120,
  );
  if (built === undefined) throw new Error('no export');
  return built;
}

/** Ali's export, built, emailed, downloaded whole and resumed, and checked against the api. */
async function aliExports(filled: Filled): Promise<Downloaded> {
  const { aliCookie } = filled;
  const exported = await builtExport(aliCookie, filled, 'Ali');
  expectEqual([exported.documentCount, exported.leftOutCount], [3, 1], 'documents in, left out');
  await step(
    'the ready email reaches Ali in the Mailpit, linking to the Exports page',
    async () => {
      const email = await latestEmailTo(ali.email);
      expectEqual(email.Subject, `Your export of "${folderName}" is ready`, 'subject');
      expectEqual(email.Text.includes(`${webUrl}/exports`), true, 'links to the Exports page');
    },
  );
  let downloaded: Downloaded | undefined;
  await step(
    'GET /api/v1/exports/{id}/download sends the whole ZIP, taking byte ranges',
    async () => {
      downloaded = await downloadWhole(exported, aliCookie);
    },
  );
  if (downloaded === undefined) throw new Error('no download');
  const alis = downloaded;
  await step('a download cut off halfway resumes with Range to the same bytes', async () => {
    await resumesWithRange(alis, aliCookie);
  });
  await filesAreTheApis(alis, filled);
  await step(
    'an export never holds a document past Ali’s level: View-only, limited and trashed never in files/ or text/',
    () => {
      holdsNothingPastLevel(alis);
    },
  );
  const keep = process.env['SMOKE_EXPORT_KEEP'];
  if (keep !== undefined) await writeFile(join(keep, exported.fileName ?? 'export.zip'), alis.zip);
  return alis;
}

/**
 * Ali's documents:read token downloads his export; Sara exports too, and her team:read token (a
 * scope a Member can't pick: each of theirs gives documents:read) is refused hers; Ali's download
 * of hers and hers (the Owner's) of his answer 404. Answers Sara's, downloaded.
 */
async function onlyTheStarterDownloads(filled: Filled, alis: Downloaded): Promise<Downloaded> {
  const reading = await makeToken(ali, filled.aliCookie, {
    name: 'Export reader',
    scopes: ['documents:read'],
  });
  await step('Ali’s documents:read token downloads his export whole', async () => {
    const byToken = await download(alis.exported.id, { authorization: `Bearer ${reading.token}` });
    expectEqual(
      [byToken.status, sha256(Buffer.from(await byToken.arrayBuffer()))],
      [200, sha256(alis.zip)],
      'token download',
    );
  });
  const sarasExport = await builtExport(filled.saraCookie, filled, 'Sara');
  let saras: Downloaded | undefined;
  await step('Sara downloads her export whole', async () => {
    saras = await downloadWhole(sarasExport, filled.saraCookie);
  });
  const other = await makeToken(sara, filled.saraCookie, {
    name: 'Team reader',
    scopes: ['team:read'],
  });
  await step('Sara’s team:read token is refused her export: 403 insufficient_scope', async () => {
    const refused = await download(sarasExport.id, { authorization: `Bearer ${other.token}` });
    expectEqual(
      [refused.status, (JSON.parse(await refused.text()) as { code: string }).code],
      [403, 'insufficient_scope'],
      'refused',
    );
  });
  await step(
    'only the starter downloads: Ali’s download of Sara’s export, and Sara’s (the Owner’s) of Ali’s, answer 404',
    async () => {
      for (const [id, cookie] of [
        [sarasExport.id, filled.aliCookie],
        [alis.exported.id, filled.saraCookie],
      ] as const) {
        const refused = await download(id, { cookie });
        expectEqual(
          [refused.status, (JSON.parse(await refused.text()) as { code: string }).code],
          [404, 'export_not_found'],
          'refused',
        );
      }
    },
  );
  if (saras === undefined) throw new Error('no download');
  return saras;
}

/**
 * Runs this pass for `pnpm smoke` as a process of its own, its web helpers reaching its own
 * project's web port (`EXPORT_WEB_PORT`, 3996 unless set), beside the other passes'. Throws when
 * it fails; it removes its project either way.
 */
export async function exportPassOnItsOwn(): Promise<void> {
  const pass = spawn(process.execPath, ['scripts/smoke-export.ts'], {
    cwd: rootDir,
    env: { ...process.env, WEB_PORT: process.env['EXPORT_WEB_PORT'] ?? '3996' },
    stdio: 'inherit',
  });
  const [status] = (await once(pass, 'exit')) as [number | null];
  if (status !== 0) throw new Error(`the export pass exited with ${String(status)}`);
}

if (import.meta.main) {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void removeExportStack().finally(() => process.exit(130));
    });
  }
  try {
    await exportPass();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
