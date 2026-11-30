// The Compose project of the backup pass of `pnpm smoke` (scripts/smoke-backup.ts): a second,
// short-lived project from the same built images, on local disk, with its own plugins folder
// (Auto-tag and Settings check), OCR languages and backups folders, all writable by the api's user
// as a restore needs, its own fake AI server, and secrets set that a backup must never hold (a
// previous secrets key, an S3 secret and an SMTP password, besides SECRETS_KEY). Started, emptied
// for a fresh install, and removed with its volumes and folders.
import { randomBytes } from 'node:crypto';
import { chmod, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  composeOn,
  type ComposeResult,
  type ComposeStdio,
  envSettings,
  rootDir,
  runChecked,
  waitSeconds,
} from './smoke-compose.ts';
import { expectEqual, step, webPort } from './smoke-http.ts';
import { SmokePluginsFolder } from './smoke-plugins.ts';

const project = 'paperstack-smoke-backup';
/** Where this project publishes its fake AI server's control address, beside the smoke stack's. */
export const fakeAiUrl = `http://127.0.0.1:${process.env['SMOKE_FAKE_AI_PORT'] ?? '8997'}/fake`;

/** The folders the api has inside its container (compose.yaml, apps/api/Dockerfile). */
export const backupsPath = '/var/lib/paperstack/backups';
const pluginsPath = '/var/lib/paperstack/plugins';
const ocrLanguagesPath = '/usr/share/tessdata/extra';

/** Fresh each run, so nothing could hold it before. */
export const fresh = (prefix: string) => `${prefix}-${randomBytes(12).toString('hex')}`;

/** Settings no backup may hold, besides SECRETS_KEY: set on both installs, as on a real server. */
export const secretSettings = {
  SECRETS_PREVIOUS_KEYS: randomBytes(32).toString('hex'),
  STORAGE_S3_SECRET_ACCESS_KEY: fresh('s3-secret'),
  SMTP_PASSWORD: fresh('smtp-password'),
};

/** The install's folders on this computer. */
interface Folders {
  plugins: SmokePluginsFolder;
  ocrLanguages: string;
  backups: string;
  /** Where the backup is kept off the server while the install is replaced. */
  kept: string;
}

let folders: Folders | undefined;

/** The install's folders, once made. */
export function stackFolders(): Folders {
  if (folders === undefined) throw new Error('The backup pass has no folders yet');
  return folders;
}

const piped: ComposeStdio = { stdout: 'pipe', stderr: 'pipe' };
export const shown: ComposeStdio = { stdout: 'inherit', stderr: 'inherit' };

/** Runs `docker compose` on this pass's project, with `stdio` (captured by default). */
export function compose(args: string[], stdio: ComposeStdio = piped): Promise<ComposeResult> {
  const env = {
    WEB_PORT: webPort,
    SMOKE_FAKE_AI_PORT: new URL(fakeAiUrl).port,
    SECRETS_KEY: envSettings['SECRETS_KEY'] ?? '',
    ...secretSettings,
    PLUGINS_FOLDER: folders?.plugins.path ?? '',
    OCR_LANGUAGES_FOLDER: folders?.ocrLanguages ?? '',
    BACKUPS_FOLDER: folders?.backups ?? '',
  };
  return composeOn(project, ['compose.yaml', 'compose.smoke.yaml'], env, args, stdio);
}

/** `docker compose exec -T api <command>` (no terminal attached), given `input` on stdin. */
export const inApi = (command: string[], input?: string) =>
  compose(['exec', '-T', 'api', ...command], { ...piped, input });

/** `docker compose exec -T api paperstack <args>`, given `input` on stdin. */
export const paperstack = (args: string[], input?: string) => inApi(['paperstack', ...args], input);

/** Starts the install (not the S3 and email services) and waits until it is healthy. */
export async function startInstall(what: string): Promise<void> {
  await step(
    `docker compose up starts ${what}`,
    async () => {
      const services = ['postgres', 'valkey', 'api', 'worker', 'web', 'fake-ai'];
      const started = await compose(
        ['up', '--no-build', '--wait', '--wait-timeout', String(waitSeconds), ...services],
        shown,
      );
      expectEqual(started.status, 0, `docker compose up of ${project} exit code`);
    },
    0,
  );
}

/** Runs `sql` in this project's database; its rows, each its columns joined by `|`. */
export async function rowsOf(sql: string): Promise<string[]> {
  const ran = await compose([
    ...['exec', '-T', 'postgres', 'psql', '-U', 'paperstack', '-d', 'paperstack', '-tA'],
    ...['-c', sql],
  ]);
  expectEqual(ran.status, 0, `psql exit code (${ran.stderr})`);
  return ran.stdout.split('\n').filter((line) => line !== '');
}

/**
 * Makes the plugins folder with Auto-tag and Settings check, and empty OCR languages and backups
 * folders, all writable by the api's user (a restore puts the plugins and OCR languages back), and
 * the folder the backup is kept in off the server.
 */
export async function makeFolders(): Promise<void> {
  const plugins = await SmokePluginsFolder.empty();
  await plugins.addExample('auto-tag', 'auto-tag');
  await plugins.addSettingsCheck();
  await runChecked('chmod', ['-R', 'a+rwX', plugins.path], { cwd: rootDir });
  const folder = async (name: string) => {
    const path = await mkdtemp(join(tmpdir(), `paperstack-smoke-backup-${name}-`));
    await chmod(path, 0o777);
    return path;
  };
  folders = {
    plugins,
    ocrLanguages: await folder('ocr-languages'),
    backups: await folder('backups'),
    kept: await folder('kept'),
  };
}

/** Lets this computer's user remove what the api wrote into the folders (its user is uid 1000). */
async function openFolders(): Promise<void> {
  await compose(
    ['exec', '-T', '--user', 'root', 'api', 'chmod', '-R', 'a+rwX'].concat(
      pluginsPath,
      ocrLanguagesPath,
      backupsPath,
    ),
  );
}

/** Removes the install with its volumes and empties its folders, as a new server would have them. */
export async function removeInstall(): Promise<void> {
  const { plugins, ocrLanguages, backups } = stackFolders();
  await openFolders();
  const down = await compose(['down', '--volumes', '--remove-orphans'], shown);
  expectEqual(down.status, 0, 'docker compose down exit code');
  for (const folder of [plugins.path, ocrLanguages, backups]) {
    for (const entry of await readdir(folder)) {
      await rm(join(folder, entry), { recursive: true, force: true });
    }
  }
}

/** Removes this pass's project (containers, network, volumes) and its folders, once. */
export async function removeBackupStack(): Promise<void> {
  if (folders === undefined) return;
  const { plugins, ...others } = folders;
  console.log(`\nRemoving ${project} (containers, network, volumes)`);
  try {
    await openFolders();
    const down = await compose(['down', '--volumes', '--remove-orphans'], shown);
    if (down.status !== 0) throw new Error(`docker compose down of ${project} failed`);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    folders = undefined;
    await plugins.removeAll();
    for (const folder of Object.values(others)) await rm(folder, { recursive: true, force: true });
  }
}
