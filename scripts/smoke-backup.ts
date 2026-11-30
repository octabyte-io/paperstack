// The backup pass of `pnpm smoke` (scripts/smoke.ts), run as a process of its own with WEB_PORT set
// to its project's web port, so the smoke's web helpers (scripts/smoke-http.ts) reach it: a second,
// short-lived Compose project from the same built images, on local disk, with its own plugins, OCR
// languages and backups folders, its own fake AI server, and secrets set that a backup must never
// hold (a previous secrets key, an S3 secret and an SMTP password, besides SECRETS_KEY). In order:
// `paperstack setup` makes Ali the Owner and Sara joins as a Member; Auto-tag, OCR, AI and the
// test-only Settings check are installed, Settings check's API key and AI's key saved as plugin
// secrets; a tag and a field are made, and a lease (two versions, tagged, a field value), a text
// invoice (AI suggests a title and a description) and a receipt photo (OCR reads "Starbucks") are
// uploaded. Ali's view through the api is taken: every document, version (downloaded), tag, field
// value, file text with OCR's words, OCR status and AI suggestion, the tags, the fields, the audit
// log and Auto-tag's plugin data. Then `paperstack backup` runs while uploads go on in a loop; the
// file is its owner's only (0600, no `.partial` left), `restore --check` says "Backup OK", and no
// byte of it holds a secret (settings.env names each, blank), nor does the database copy opened
// with pg_restore hold a plugin secret's plain value, only its locked form. The backup is copied
// off, the project is removed with its volumes and its folders emptied, and a fresh `docker compose
// up` gets the backup copied into its backups folder and `paperstack restore`. Then Ali signs in
// with his old password and sees exactly what he saw, every file byte for byte, the audit log has
// its old entries and "restored from backup", Auto-tag's data is kept and tags a fresh PDF, Settings
// check turned on gets its API key unlocked in its hook, Sara's old session fails, every upload of
// the loop the backup kept downloads whole, and a second restore onto the install, now with data,
// is refused without --replace. The project, its volumes and its folders are removed at the end,
// whether or not it passed.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { chmod, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  invoiceAnswer,
  invoicePdf,
  realPdf,
  receiptPicture,
  smokeFakeAiAddress,
} from '@paperstack/config/test-files';
import { type ComposeResult, rootDir } from './smoke-compose.ts';
import { isFoundByText, uploadOnce } from './smoke-file-texts.ts';
import {
  downloadFile,
  expectEqual,
  get,
  joinedTeammate,
  patch,
  post,
  put,
  sha256,
  signIn,
  step,
} from './smoke-http.ts';
import { isAutoTagged } from './smoke-plugin-events.ts';
import { settingsReportsIn } from './smoke-plugin-settings.ts';
import { addVersion } from './smoke-versions.ts';
import {
  compose,
  fakeAiUrl,
  fresh,
  makeFolders,
  paperstack,
  removeBackupStack,
  removeInstall,
  rowsOf,
  shown,
  stackFolders,
  startInstall,
} from './smoke-backup-stack.ts';
import {
  backupHoldsNoSecret,
  backupWhileUploading,
  type DuringBackup,
} from './smoke-backup-file.ts';
import {
  everyItem,
  keep,
  type Kept,
  pluginCall,
  settledViewOf,
  viewOf,
} from './smoke-backup-view.ts';

/** The Owner `paperstack setup` makes, and the Member who joins. */
const ali = {
  organization: 'Smoke Backups',
  name: 'Ali Hassan',
  email: 'ali@backup.smoke.example',
  password: 'saffron ferries drift 9 quiet bells',
};
const sara = {
  email: 'sara@backup.smoke.example',
  name: 'Sara Khan',
  role: 'member' as const,
  password: 'pebble lanterns hum 4 over docks',
};

/** The plugin secrets saved: Settings check's API key and AI's key. */
const settingsCheckKey = fresh('settings-check-key');
const aiKey = fresh('sk-backup');

/** Only what a command printed and how it ended. */
const printed = ({ status, stdout, stderr }: ComposeResult) => ({ status, stdout, stderr });

/** Auto-tag's plugin data on `documents`, as its table holds it. */
const autoTagData = (documents: Kept[]) =>
  rowsOf(
    `select document_id, tag_name, coalesce(version_number::text, '')
     from plugin_auto_tag.tagged_documents
     where document_id in (${documents.map(({ id }) => `'${id}'`).join(', ')}) order by 1, 2, 3`,
  );

/** An audit log entry, the fields checked here. */
interface AuditEntry {
  id: string;
  activity: string;
  doer: { kind: string };
  fromCommandLine: boolean;
}

/** What was filled in before the backup, and how Ali saw it. */
interface Filled {
  saraCookie: string;
  documents: Kept[];
  view: unknown;
  audit: unknown[];
  autoTag: string[];
}

/** Runs the backup pass on its own Compose project, removing it at the end. */
async function backupPass(): Promise<void> {
  console.log('\nBackup pass: a filled install backed up, removed, and restored onto a fresh one');
  await makeFolders();
  try {
    await startInstall('the install to back up');
    const cookie = await setUp();
    const filled = await fill(cookie);
    const { file, during } = await backupWhileUploading(cookie);
    await backupHoldsNoSecret(file, {
      'Settings check’s API key': settingsCheckKey,
      'AI’s key': aiKey,
    });
    await replaceInstall(file);
    await restoredAsBefore(filled, during);
    await restoreOntoDataIsRefused(file);
  } catch (error) {
    await compose(['logs', '--no-color', '--timestamps'], shown);
    throw error;
  } finally {
    await removeBackupStack();
  }
}

/**
 * The install goes, with its volumes and its folders' contents (a new server); a fresh one starts,
 * gets the kept backup copied into its backups folder, and `paperstack restore` brings it back.
 */
async function replaceInstall(file: string): Promise<void> {
  const { backups, kept } = stackFolders();
  await step(
    'docker compose down --volumes removes the install; its folders are emptied',
    removeInstall,
    0,
  );
  await startInstall('a fresh install');
  await step('the kept backup is copied into the backups folder', async () => {
    await copyFile(join(kept, file), join(backups, file));
    await chmod(join(backups, file), 0o644);
  });
  await step(
    'docker compose exec api paperstack restore brings the backup back',
    async () => {
      const restored = await paperstack(['restore', file]);
      expectEqual(
        { status: restored.status, first: restored.stdout.split('\n')[0]?.split(', made ')[0] },
        { status: 0, first: `Restored ${file}` },
        `restore (${restored.stdout}${restored.stderr})`,
      );
    },
    0,
  );
  // The api restarted itself and the worker lost its database: Compose starts them again.
  await startInstall('the restored install');
}

/**
 * Ali signs in with his old password and sees what he saw; the audit log keeps its entries and
 * adds "restored from backup"; Auto-tag's data is kept and it tags a fresh PDF; Settings check's
 * API key unlocks in its hook; Sara's old session fails; the loop's uploads the backup kept are whole.
 */
async function restoredAsBefore(filled: Filled, during: DuringBackup[]): Promise<void> {
  let cookie = '';
  await step('Ali signs in with his old password', async () => {
    cookie = await signIn(ali.email, ali.password);
  });
  await step('Sara’s old session fails: 401', async () => {
    expectEqual((await get('/api/v1/me', filled.saraCookie)).status, 401, 'GET /api/v1/me status');
  });
  await step('the audit log keeps every old entry and adds restored from backup', async () => {
    const entries = (await everyItem('/api/v1/audit-entries', cookie)) as AuditEntry[];
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const old = filled.audit as { id: string }[];
    expectEqual(
      old.map(({ id }) => byId.get(id)),
      old,
      'the old entries',
    );
    const restored = entries
      .filter(({ activity }) => activity === 'organization.restored_from_backup')
      .map(({ doer, fromCommandLine }) => ({ doer: doer.kind, fromCommandLine }));
    expectEqual(
      restored,
      [{ doer: 'system', fromCommandLine: true }],
      '"restored from backup" entries',
    );
  });
  await step(
    'every document, version (byte for byte), tag, field value, OCR text and AI suggestion is as before',
    async () => {
      expectEqual(await viewOf(cookie, filled.documents), filled.view, 'Ali’s view');
    },
    60,
  );
  await step('each version downloads byte for byte as uploaded', async () => {
    for (const { id, name, versions } of filled.documents) {
      for (const [index, file] of versions.entries()) {
        const downloaded = await downloadFile(cookie, id, index + 1);
        expectEqual(
          downloaded,
          { ...downloaded, status: 200, sha256: file },
          `${name} version ${String(index + 1)}`,
        );
      }
    }
  });
  await isFoundByText(cookie, filled.documents[2]?.id ?? '', 'Starbucks', 'the restored receipt');
  await step('Auto-tag’s plugin data is kept', async () => {
    expectEqual(await autoTagData(filled.documents), filled.autoTag, 'Auto-tag’s records');
  });
  const pdf = await uploadOnce(cookie, { name: 'after-restore.pdf', bytes: realPdf(2048) });
  await isAutoTagged(cookie, pdf, 'PDF', 'a PDF uploaded after the restore');
  await settingsCheckSecretUnlocks(cookie);
  await step('each upload the backup kept from while it ran downloads whole', async () => {
    let kept = 0;
    for (const { id, file } of during) {
      const downloaded = await downloadFile(cookie, id);
      if (downloaded.status === 404) continue;
      kept += 1;
      expectEqual([downloaded.status, downloaded.sha256], [200, file], 'download');
    }
    console.log(`  (${String(kept)} of ${String(during.length)} were in the backup)`);
  });
}

/** Settings check, turned on, runs its onEnable hook in the worker with its API key unlocked. */
async function settingsCheckSecretUnlocks(cookie: string): Promise<void> {
  await step(
    'POST /api/v1/plugins/settings-check/enable turns Settings check on, its hook passing',
    async () => {
      const enabled = await post(
        '/api/v1/plugins/settings-check/enable',
        { approvedScopes: [] },
        cookie,
      );
      expectEqual(enabled.status, 200, `enable status (${enabled.body})`);
    },
    0,
  );
  await step('its onEnable hook got the API key, unlocked with the environment key', async () => {
    const log = await compose(['logs', '--no-color', 'worker']);
    const onEnable = settingsReportsIn(log.stdout).filter(({ run }) => run === 'onEnable');
    expectEqual(
      onEnable.at(-1)?.secrets['apiKey'],
      { sha256: createHash('sha256').update(settingsCheckKey).digest('hex'), type: 'string' },
      'the API key in onEnable',
    );
  });
}

/** A second restore onto the install, now with data, is refused without --replace. */
async function restoreOntoDataIsRefused(file: string): Promise<void> {
  await step(
    'a restore onto the install, now with data, is refused without --replace',
    async () => {
      expectEqual(
        printed(await paperstack(['restore', file])),
        {
          status: 1,
          stdout: '',
          stderr: [
            "error: this install already has data (its setup is done), so restore won't overwrite it",
            'hint: to replace everything on it with the backup, run the same restore with --replace.',
            '',
          ].join('\n'),
        },
        'exit and output',
      );
    },
  );
}

/** `paperstack setup` makes Ali the Owner; Sara joins as a Member. Answers Ali's cookie. */
async function setUp(): Promise<string> {
  await step(
    'docker compose exec api paperstack setup --password-stdin makes Ali the Owner',
    async () => {
      const ran = await paperstack(
        [
          ...['setup', '--organization', ali.organization, '--name', ali.name],
          ...['--email', ali.email, '--password-stdin'],
        ],
        `${ali.password}\n`,
      );
      expectEqual(ran.status, 0, `exit code (${ran.stderr})`);
    },
    0,
  );
  return signIn(ali.email, ali.password);
}

/** Installs plugin `name` and turns it on as `cookie`, approving `scopes`. */
export async function turnOn(cookie: string, name: string, scopes: string[]): Promise<void> {
  await step(
    `POST /api/v1/plugins/${name}/install and enable turn ${name} on`,
    async () => {
      expectEqual(
        (await post(`/api/v1/plugins/${name}/install`, {}, cookie)).status,
        200,
        'install status',
      );
      const enabled = await post(
        `/api/v1/plugins/${name}/enable`,
        { approvedScopes: scopes },
        cookie,
      );
      expectEqual(enabled.status, 200, `enable status (${enabled.body})`);
    },
    0,
  );
}

/** Saves `settings` of plugin `name` as `cookie`; no answer holds a secret. */
async function saveSettings(cookie: string, name: string, settings: Record<string, unknown>) {
  await step(`PATCH /api/v1/plugins/${name}/settings saves its settings and secret`, async () => {
    const saved = await patch(`/api/v1/plugins/${name}/settings`, { settings }, cookie);
    expectEqual(saved.status, 200, `PATCH status (${saved.body})`);
    const { missingRequired } = JSON.parse(saved.body) as { missingRequired: string[] };
    expectEqual(missingRequired, [], 'missing settings');
  });
}

/**
 * Fills the install as Ali (`cookie`): Sara joins; Auto-tag, OCR, AI and Settings check with their
 * secrets; a tagged lease with two versions and a field value, an invoice AI made suggestions for
 * and a receipt OCR read. Then takes Ali's view of it all.
 */
async function fill(cookie: string): Promise<Filled> {
  let saraCookie = '';
  await step(
    'Sara joins as a Member with Ali’s invite link',
    async () => {
      saraCookie = await joinedTeammate(cookie, sara);
    },
    0,
  );
  await turnOn(cookie, 'auto-tag', ['documents:write', 'tags:write']);
  const lease = await keep(cookie, 'Lease.pdf', realPdf(3072));
  await isAutoTagged(cookie, lease.id, 'PDF', 'the lease');
  await turnOn(cookie, 'ocr', ['documents:write']);
  await turnOn(cookie, 'ai', ['documents:write', 'tags:write']);
  await saveSettings(cookie, 'ai', {
    provider: 'other',
    address: smokeFakeAiAddress,
    model: 'llama3.2',
    apiKey: aiKey,
  });
  await step(
    'POST /api/v1/plugins/settings-check/install installs Settings check, still off',
    async () => {
      const installed = await post('/api/v1/plugins/settings-check/install', {}, cookie);
      expectEqual(installed.status, 200, 'install status');
    },
    0,
  );
  await saveSettings(cookie, 'settings-check', {
    signature: 'Backed up',
    apiKey: settingsCheckKey,
  });
  await step('the fake AI server answers the invoice’s suggestions', async () => {
    const set = await fetch(`${fakeAiUrl}/answer`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ answer: invoiceAnswer }),
    });
    expectEqual(set.status, 204, 'PUT /fake/answer status');
  });

  const documents = [await leaseWithTagAndField(cookie, lease)];
  const invoice = await keep(cookie, 'invoice.pdf', invoicePdf());
  await step(
    'AI suggests a title and a description for the invoice',
    async () => {
      const { answer } = await pluginCall(cookie, 'ai', 'suggestions', invoice.id);
      const { suggestions } = answer as { suggestions: { kind: string }[] };
      expectEqual(
        suggestions.map(({ kind }) => kind),
        ['title', 'description'],
        'suggestions',
      );
    },
    120,
  );
  const receipt = await keep(cookie, 'receipt.jpg', await receiptPicture('jpg'));
  await isFoundByText(cookie, receipt.id, 'Starbucks', 'receipt.jpg', 120);
  documents.push(invoice, receipt);

  return {
    saraCookie,
    documents,
    view: await settledViewOf(cookie, documents, 'Ali'),
    audit: await everyItem('/api/v1/audit-entries', cookie),
    autoTag: await autoTagData(documents),
  };
}

/**
 * The lease Auto-tag tagged "PDF" (`lease`): Ali tags it "Contracts", sets its "Contract number"
 * and adds version 2. Answers it with both versions' SHA-256.
 */
async function leaseWithTagAndField(cookie: string, lease: Kept): Promise<Kept> {
  const second = realPdf(5000);
  await step(
    'Ali tags the lease Contracts, sets its Contract number and adds version 2',
    async () => {
      const tag = await post('/api/v1/tags', { name: 'Contracts', color: 'teal' }, cookie);
      expectEqual(tag.status, 201, 'POST /api/v1/tags status');
      const tagId = (JSON.parse(tag.body) as { id: string }).id;
      const tagged = await put(`/api/v1/documents/${lease.id}/tags/${tagId}`, cookie);
      expectEqual(tagged.status, 200, 'PUT tag status');
      const field = await post('/api/v1/fields', { name: 'Contract number', type: 'text' }, cookie);
      expectEqual(field.status, 201, 'POST /api/v1/fields status');
      const fieldId = (JSON.parse(field.body) as { id: string }).id;
      const set = await put(`/api/v1/documents/${lease.id}/fields/${fieldId}`, cookie, {
        value: 'L-2026-117',
      });
      expectEqual(set.status, 200, 'PUT field status');
      const added = await addVersion(cookie, lease.id, { name: 'Lease.pdf', bytes: second }, '');
      expectEqual(added, 201, 'POST /versions status');
    },
    0,
  );
  return { ...lease, versions: [...lease.versions, sha256(second)] };
}

/**
 * Runs this pass for `pnpm smoke` as a process of its own, its web helpers reaching its own
 * project's web port (`BACKUP_WEB_PORT`, 3997 unless set), beside the smoke stack's and the
 * command-line pass's. Throws when it fails; it removes its project either way.
 */
export async function backupPassOnItsOwn(): Promise<void> {
  const pass = spawn(process.execPath, ['scripts/smoke-backup.ts'], {
    cwd: rootDir,
    env: { ...process.env, WEB_PORT: process.env['BACKUP_WEB_PORT'] ?? '3997' },
    stdio: 'inherit',
  });
  const [status] = (await once(pass, 'exit')) as [number | null];
  if (status !== 0) throw new Error(`the backup pass exited with ${String(status)}`);
}

if (import.meta.main) {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void removeBackupStack().finally(() => process.exit(130));
    });
  }
  try {
    await backupPass();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
