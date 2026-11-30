// The Compose project of the export pass of `pnpm smoke` (scripts/smoke-export.ts): another short-lived
// project from the same built images, on local disk (no S3: the api tests cover Garage), with email
// going to the smoke Mailpit and its own empty plugins, OCR languages and backups folders. Started,
// and removed with its volumes and folders. Also reads a ZIP back the way a person's computer opens it.
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import yauzl from 'yauzl';
import {
  composeOn,
  type ComposeResult,
  type ComposeStdio,
  envSettings,
  rootDir,
  waitSeconds,
} from './smoke-compose.ts';
import { expectEqual, step, webPort, webUrl } from './smoke-http.ts';
import { SmokePluginsFolder } from './smoke-plugins.ts';

/** The Owner `paperstack setup` makes, and the Member who joins. */
export const sara = {
  organization: 'Smoke Exports',
  name: 'Sara Khan',
  email: 'sara@export.smoke.example',
  password: 'copper gulls circle 6 slow tides',
};
export const ali = {
  email: 'ali@export.smoke.example',
  name: 'Ali Hassan',
  role: 'member' as const,
  password: 'maple barges float 3 under bridges',
};
export const folderName = 'Invoices 2026';

const project = 'paperstack-smoke-export';
const files = ['compose.yaml', 'compose.smoke.yaml'];
/** The backups folder inside the api container (compose.yaml, apps/api/Dockerfile). */
export const backupsPath = '/var/lib/paperstack/backups';

/** The install's folders on this computer. */
interface Folders {
  plugins: SmokePluginsFolder;
  ocrLanguages: string;
  backups: string;
}

let folders: Folders | undefined;

/** The backups folder on this computer, once made. */
export function backupsFolder(): string {
  if (folders === undefined) throw new Error('The export pass has no folders yet');
  return folders.backups;
}

const piped: ComposeStdio = { stdout: 'pipe', stderr: 'pipe' };
const shown: ComposeStdio = { stdout: 'inherit', stderr: 'inherit' };

/** The settings this project runs with: email to the smoke Mailpit, and its own folders. */
const settings = () => ({
  WEB_PORT: webPort,
  SECRETS_KEY: envSettings['SECRETS_KEY'] ?? '',
  PUBLIC_URL: webUrl,
  SMTP_HOST: 'mailpit',
  SMTP_PORT: '1025',
  SMTP_SECURITY: 'none',
  SMTP_FROM_ADDRESS: 'exports@smoke.example',
  PLUGINS_FOLDER: folders?.plugins.path ?? '',
  OCR_LANGUAGES_FOLDER: folders?.ocrLanguages ?? '',
  BACKUPS_FOLDER: folders?.backups ?? '',
});

/** Runs `docker compose` on this pass's project (with the email profile), `stdio` captured by default. */
export function compose(args: string[], stdio: ComposeStdio = piped): Promise<ComposeResult> {
  return composeOn(project, files, settings(), ['--profile', 'email', ...args], stdio);
}

/** `docker compose exec -T <service> paperstack <args>` (no terminal attached). */
export const paperstackIn = (service: 'api' | 'worker', args: string[], input?: string) =>
  compose(['exec', '-T', service, 'paperstack', ...args], { ...piped, input });

/** How a command whose standard output is bytes (such as a ZIP) ended. */
export interface BytesResult {
  status: number | null;
  stdout: Buffer;
  stderr: string;
}

/** `docker compose exec -T api paperstack <args>`, its standard output kept as bytes. */
export async function paperstackBytes(args: string[]): Promise<BytesResult> {
  const fileArgs = files.flatMap((file) => ['--file', file]);
  const child = spawn(
    'docker',
    ['compose', '--project-name', project, ...fileArgs, 'exec', '-T', 'api', 'paperstack', ...args],
    { cwd: rootDir, env: { ...process.env, ...settings() }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const [stdout, stderr, status] = await Promise.all([
    buffer(child.stdout),
    buffer(child.stderr),
    new Promise<number | null>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', resolve);
    }),
  ]);
  return { status, stdout, stderr: stderr.toString('utf8') };
}

/** Starts the install with the Mailpit (no fake AI, no Garage) and waits until it is healthy. */
export async function startInstall(): Promise<void> {
  const plugins = await SmokePluginsFolder.empty();
  const folder = async (name: string) => {
    const path = await mkdtemp(join(tmpdir(), `paperstack-smoke-export-${name}-`));
    await chmod(path, 0o777);
    return path;
  };
  folders = {
    plugins,
    ocrLanguages: await folder('ocr-languages'),
    backups: await folder('backups'),
  };
  await step(
    `docker compose up starts ${project} with email going to a Mailpit`,
    async () => {
      const services = ['postgres', 'valkey', 'api', 'worker', 'web', 'mailpit'];
      const up = ['up', '--no-build', '--wait', '--wait-timeout', String(waitSeconds)];
      const started = await compose([...up, ...services], shown);
      expectEqual(started.status, 0, `docker compose up of ${project} exit code`);
    },
    0,
  );
}

/** Lets this computer's user read and remove what the api wrote into the backups folder. */
export async function openBackups(): Promise<void> {
  const opened = await compose([
    'exec',
    '-T',
    '--user',
    'root',
    'api',
    'chmod',
    '-R',
    'a+rwX',
    backupsPath,
  ]);
  expectEqual(opened.status, 0, `chmod of the backups folder exit code (${opened.stderr})`);
}

/** Prints this project's logs, when a step failed. */
export async function showLogs(): Promise<void> {
  await compose(['logs', '--no-color', '--timestamps'], shown);
}

/** Removes this pass's project (containers, network, volumes) and its folders, once. */
export async function removeExportStack(): Promise<void> {
  if (folders === undefined) return;
  const { plugins, ocrLanguages, backups } = folders;
  console.log(`\nRemoving ${project} (containers, network, volumes)`);
  try {
    await openBackups().catch(() => undefined);
    const down = await compose(['down', '--volumes', '--remove-orphans'], shown);
    if (down.status !== 0) throw new Error(`docker compose down of ${project} failed`);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    folders = undefined;
    await plugins.removeAll();
    for (const folder of [ocrLanguages, backups])
      await rm(folder, { recursive: true, force: true });
  }
}

/** Every path in the ZIP `zip` with its bytes (empty for a folder), in the ZIP's own order. */
export async function unzip(zip: Buffer): Promise<Map<string, Buffer>> {
  const file = await yauzl.fromBufferPromise(zip, { lazyEntries: true, strictFileNames: true });
  const entries = new Map<string, Buffer>();
  const read = Promise.withResolvers<Map<string, Buffer>>();
  file.on('error', read.reject);
  file.on('end', () => {
    read.resolve(entries);
  });
  file.on('entry', (entry: yauzl.Entry) => {
    file
      .openReadStreamPromise(entry)
      .then(buffer)
      .then((bytes) => {
        entries.set(entry.fileName, bytes);
        file.readEntry();
      }, read.reject);
  });
  file.readEntry();
  return read.promise;
}
